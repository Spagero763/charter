use serde::Deserialize;
use std::collections::BTreeMap;

#[derive(Deserialize, Clone)]
pub struct Mandate {
    pub allowed: Vec<String>,
    pub stable: Vec<String>,
    pub max_position_bps: u64,
    pub min_stable_bps: u64,
    pub max_trade_bps: u64,
    pub max_slippage_bps: u64,
    pub max_trades_per_day: u64,
    pub drawdown_stop_bps: u64,
}

pub struct Book<'a> {
    pub mandate: &'a Mandate,
    // asset -> value in USDC micro units
    pub values: BTreeMap<String, u64>,
    pub nav: u64,
    pub price_e6: u64,
    pub hwm_price_e6: u64,
    pub trades_today: u64,
}

pub struct Trade<'a> {
    pub sell: &'a str,
    pub buy: &'a str,
    pub in_usd_e6: u64,
    pub out_usd_e6: u64,
}

pub struct Rejection {
    pub rule: &'static str,
    pub detail: String,
}

fn bps(part: u64, whole: u64) -> u64 {
    if whole == 0 {
        return 0;
    }
    (part as u128 * 10_000 / whole as u128) as u64
}

impl Mandate {
    pub fn is_stable(&self, asset: &str) -> bool {
        self.stable.iter().any(|s| s == asset)
    }
}

impl<'a> Book<'a> {
    pub fn drawdown_bps(&self) -> u64 {
        if self.price_e6 >= self.hwm_price_e6 { 0 } else { bps(self.hwm_price_e6 - self.price_e6, self.hwm_price_e6) }
    }

    pub fn check(&self, t: &Trade) -> Result<(), Rejection> {
        let m = self.mandate;
        let rej = |rule: &'static str, detail: String| Err(Rejection { rule, detail });

        if t.sell == t.buy {
            return rej("assets", "same asset on both sides".into());
        }
        for a in [t.sell, t.buy] {
            if !m.allowed.iter().any(|x| x == a) {
                return rej("allowed_assets", format!("{} is outside the mandate", short(a)));
            }
        }
        if self.trades_today >= m.max_trades_per_day {
            return rej("max_trades_per_day", format!("{} trades already today, limit {}", self.trades_today, m.max_trades_per_day));
        }
        if t.in_usd_e6 == 0 {
            return rej("size", "trade has no value".into());
        }
        let cost = bps(t.in_usd_e6.saturating_sub(t.out_usd_e6), t.in_usd_e6);
        if cost > m.max_slippage_bps {
            return rej("max_slippage", format!("quote costs {cost} bps, limit {}", m.max_slippage_bps));
        }
        let size = bps(t.in_usd_e6, self.nav);
        if size > m.max_trade_bps {
            return rej("max_trade_size", format!("trade is {size} bps of NAV, limit {}", m.max_trade_bps));
        }
        let dd = self.drawdown_bps();
        if dd >= m.drawdown_stop_bps && !m.is_stable(t.buy) {
            return rej("drawdown_stop", format!("drawdown {dd} bps from peak, only moves into stablecoins allowed"));
        }

        let mut after = self.values.clone();
        let sell_v = after.entry(t.sell.into()).or_insert(0);
        *sell_v = sell_v.saturating_sub(t.in_usd_e6);
        *after.entry(t.buy.into()).or_insert(0) += t.out_usd_e6;
        let nav_after: u64 = after.values().sum();

        for (asset, v) in &after {
            if !m.is_stable(asset) {
                let share = bps(*v, nav_after);
                if share > m.max_position_bps {
                    return rej("max_position", format!("one asset would be {share} bps of NAV, limit {}", m.max_position_bps));
                }
            }
        }
        let stable: u64 = after.iter().filter(|(a, _)| m.is_stable(a)).map(|(_, v)| *v).sum();
        let stable_share = bps(stable, nav_after);
        if stable_share < m.min_stable_bps {
            return rej("min_stable", format!("stablecoins would be {stable_share} bps of NAV, floor {}", m.min_stable_bps));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const USDC: &str = "nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1";
    const NEAR: &str = "nep141:wrap.near";
    const BTC: &str = "nep141:btc.omft.near";

    fn mandate() -> Mandate {
        Mandate {
            allowed: vec![NEAR.into(), BTC.into(), USDC.into()],
            stable: vec![USDC.into()],
            max_position_bps: 4000,
            min_stable_bps: 2000,
            max_trade_bps: 2500,
            max_slippage_bps: 100,
            max_trades_per_day: 4,
            drawdown_stop_bps: 1500,
        }
    }

    fn book<'a>(m: &'a Mandate, usdc: u64, near: u64) -> Book<'a> {
        let mut values = BTreeMap::new();
        values.insert(USDC.to_string(), usdc);
        if near > 0 {
            values.insert(NEAR.to_string(), near);
        }
        Book { mandate: m, values, nav: usdc + near, price_e6: 1_000_000, hwm_price_e6: 1_000_000, trades_today: 0 }
    }

    fn trade<'a>(sell: &'a str, buy: &'a str, usd: u64) -> Trade<'a> {
        Trade { sell, buy, in_usd_e6: usd, out_usd_e6: usd - usd / 400 }
    }

    #[test]
    fn a_trade_inside_every_limit_passes() {
        let m = mandate();
        let b = book(&m, 4_000_000, 0);
        assert!(b.check(&trade(USDC, NEAR, 800_000)).is_ok());
    }

    #[test]
    fn an_asset_outside_the_mandate_is_refused() {
        let m = mandate();
        let b = book(&m, 4_000_000, 0);
        let r = b.check(&trade(USDC, "nep141:blackdragon.tkn.near", 100_000)).unwrap_err();
        assert_eq!(r.rule, "allowed_assets");
    }

    #[test]
    fn trade_size_is_capped_against_nav() {
        let m = mandate();
        let b = book(&m, 4_000_000, 0);
        let r = b.check(&trade(USDC, NEAR, 1_100_000)).unwrap_err();
        assert_eq!(r.rule, "max_trade_size");
    }

    #[test]
    fn concentration_is_judged_on_the_book_after_the_trade() {
        let m = mandate();
        let b = book(&m, 2_200_000, 1_800_000);
        let r = b.check(&trade(USDC, NEAR, 500_000)).unwrap_err();
        assert_eq!(r.rule, "max_position");
    }

    #[test]
    fn stablecoin_floor_holds() {
        let m = Mandate { max_position_bps: 10_000, max_trade_bps: 10_000, ..mandate() };
        let b = book(&m, 1_000_000, 3_000_000);
        let r = b.check(&trade(USDC, NEAR, 500_000)).unwrap_err();
        assert_eq!(r.rule, "min_stable");
    }

    #[test]
    fn an_expensive_quote_is_refused() {
        let m = mandate();
        let b = book(&m, 4_000_000, 0);
        let t = Trade { sell: USDC, buy: NEAR, in_usd_e6: 800_000, out_usd_e6: 780_000 };
        assert_eq!(b.check(&t).unwrap_err().rule, "max_slippage");
    }

    #[test]
    fn daily_cadence_is_enforced() {
        let m = mandate();
        let mut b = book(&m, 4_000_000, 0);
        b.trades_today = 4;
        assert_eq!(b.check(&trade(USDC, NEAR, 100_000)).unwrap_err().rule, "max_trades_per_day");
    }

    #[test]
    fn drawdown_stop_only_allows_moves_into_stablecoins() {
        let m = mandate();
        let mut b = book(&m, 3_000_000, 1_000_000);
        b.price_e6 = 840_000;
        b.hwm_price_e6 = 1_000_000;
        assert_eq!(b.check(&trade(USDC, NEAR, 100_000)).unwrap_err().rule, "drawdown_stop");
        assert!(b.check(&trade(NEAR, USDC, 500_000)).is_ok());
    }

    #[test]
    fn same_asset_on_both_sides_is_refused() {
        let m = mandate();
        let b = book(&m, 4_000_000, 0);
        assert_eq!(b.check(&trade(USDC, USDC, 100_000)).unwrap_err().rule, "assets");
    }
}

pub fn short(asset: &str) -> String {
    let id = asset.strip_prefix("nep141:").unwrap_or(asset);
    match id {
        "wrap.near" => "NEAR".into(),
        "17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1" => "USDC".into(),
        "usdt.tether-token.near" => "USDT".into(),
        "btc.omft.near" => "BTC".into(),
        "eth.omft.near" => "ETH".into(),
        other => other.chars().take(12).collect(),
    }
}
