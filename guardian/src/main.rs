mod api;
mod boxes;
mod clock;
mod host;

mod receipt;

use api::{Api, QuoteSpec};
use guardian::mandate::{short, Book, Mandate, Trade};
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;
use std::io::{self, Read, Write};

#[used]
#[link_section = "outlayer.manifest"]
static OUTLAYER_MANIFEST: [u8; include_bytes!("../manifest.json").len()] = *include_bytes!("../manifest.json");

const USDC: &str = "nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1";
const ONE: u128 = 1_000_000;
const DEPOSIT_TTL_MS: u64 = 24 * 3_600_000;
const SETTLE_WAIT_MS: u64 = 40_000;

#[derive(Deserialize)]
struct Input {
    op: String,
    #[serde(default)]
    run: u64,
    fund: Fund,
    #[serde(default)]
    proposal: Option<String>,
    #[serde(default)]
    deposits: Vec<Deposit>,
    #[serde(default)]
    redemptions: Vec<Redemption>,
    #[serde(default)]
    viewers: Vec<Viewer>,
    #[serde(default)]
    need_pk: bool,
}

#[derive(Deserialize)]
struct Fund {
    contract: String,
    mandate: Mandate,
    total_shares: String,
    #[serde(default)]
    hwm_price_e6: u64,
    #[serde(default)]
    trades_today: u64,
}

#[derive(Deserialize)]
struct Proposal {
    sell: String,
    buy: String,
    amount: String,
}

#[derive(Deserialize)]
struct Deposit {
    id: u64,
    deposit_address: String,
    #[serde(default)]
    ts: u64,
}

#[derive(Deserialize)]
struct Redemption {
    id: u64,
    shares: String,
    chain: String,
    to: String,
}

#[derive(Deserialize)]
struct Viewer {
    pk: String,
    #[serde(default)]
    role: String,
}

struct Executed {
    address: String,
    sell: String,
    buy: String,
    amount_in: String,
    amount_out: String,
}

fn main() {
    let mut raw = String::new();
    io::stdin().read_to_string(&mut raw).ok();
    let out = match serde_json::from_str::<Input>(&raw) {
        Ok(input) => run(input).unwrap_or_else(|e| json!({ "error": e })),
        Err(e) => json!({ "error": format!("input: {e}") }),
    };
    print!("{out}");
    io::stdout().flush().ok();
}

fn run(input: Input) -> Result<Value, String> {
    let account = hex::encode(host::public_key()?);
    let mut api = Api::new(account.clone());
    if !api.has_key() {
        return Err("partner key not available to the guardian".into());
    }
    api.login()?;
    let m = &input.fund.mandate;
    let aad = input.fund.contract.as_bytes();

    // 1. Deposits that landed in the private balance.
    let mut credited_usdc: u64 = 0;
    let mut deposits = Vec::new();
    let now = clock::now_ms();
    let deposit_cap = if input.op == "trade" { 2 } else { 5 };
    for d in input.deposits.iter().take(deposit_cap) {
        match settle_deposit(&api, &account, d, now) {
            Ok(Some((usdc, hash))) => {
                credited_usdc += usdc;
                deposits.push(json!({ "id": d.id, "status": "credited", "usdc_e6": usdc, "receipt": hash }));
            }
            Ok(None) => {}
            Err(detail) => deposits.push(json!({ "id": d.id, "status": "dropped", "detail": trim(&detail, 60) })),
        }
    }

    // 2. Mark every holding to USDC with signed quotes.
    let balances = api.balances()?;
    let mut values: BTreeMap<String, u64> = BTreeMap::new();
    for (asset, amount) in &balances {
        if !m.allowed.iter().any(|a| a == asset) {
            continue;
        }
        let v = if asset == USDC { (*amount).min(u64::MAX as u128) as u64 } else { mark(&api, &account, asset, *amount).unwrap_or(0) };
        values.insert(asset.clone(), v);
    }
    let nav_now: u64 = values.values().sum();
    let total_shares: u128 = input.fund.total_shares.parse().unwrap_or(0);
    let price_e6: u64 = if total_shares == 0 {
        ONE as u64
    } else {
        ((nav_now.saturating_sub(credited_usdc) as u128) * ONE / total_shares).max(1) as u64
    };

    let mut book = Book {
        mandate: m,
        values,
        nav: nav_now,
        price_e6,
        hwm_price_e6: input.fund.hwm_price_e6.max(price_e6),
        trades_today: input.fund.trades_today,
    };

    // 3. Redemptions paid from the stablecoin balance.
    let mut redemptions = Vec::new();
    let mut usdc_left = *book.values.get(USDC).unwrap_or(&0);
    let mut paid_out: u64 = 0;
    for r in &input.redemptions {
        let shares: u128 = r.shares.parse().unwrap_or(0);
        let payout = (shares * price_e6 as u128 / ONE) as u64;
        if payout == 0 {
            redemptions.push(json!({ "id": r.id, "status": "dropped", "detail": "nothing to pay" }));
            continue;
        }
        if payout > usdc_left {
            break;
        }
        match pay_out(&api, &account, payout, r) {
            Ok((hash, address)) => {
                usdc_left -= payout;
                paid_out += payout;
                redemptions.push(json!({ "id": r.id, "status": "paid", "usdc_e6": payout, "receipt": hash, "track": address }));
            }
            Err(detail) => redemptions.push(json!({ "id": r.id, "status": "dropped", "detail": trim(&detail, 60) })),
        }
    }
    if paid_out > 0 {
        *book.values.entry(USDC.into()).or_insert(0) = usdc_left;
        book.nav = book.values.values().sum();
    }

    let mut out = json!({
        "account": account,
        "run": input.run,
        "price_e6": price_e6,
        "nav_e6": book.nav,
        "deposits": deposits,
        "redemptions": redemptions,
    });
    if input.need_pk {
        out["enc_pk"] = json!(boxes::public_hex()?);
    }

    // 4. The proposal, opened and judged inside the enclave.
    let mut executed: Option<Executed> = None;
    if input.op == "trade" {
        let decision = match input.proposal.as_deref().map(boxes::open) {
            Some(Ok(bytes)) => match serde_json::from_slice::<Proposal>(&bytes) {
                Ok(p) => judge(&api, &account, &book, &p, aad, &mut executed),
                Err(_) => json!({ "status": "rejected", "rule": "proposal", "detail": "proposal is not well formed" }),
            },
            Some(Err(e)) => json!({ "status": "rejected", "rule": "proposal", "detail": trim(&e, 60) }),
            None => json!({ "status": "failed", "detail": "no proposal" }),
        };
        if decision["status"] == "executed" {
            let cost = decision["cost_e6"].as_u64().unwrap_or(0);
            book.nav = book.nav.saturating_sub(cost);
            out["nav_e6"] = json!(book.nav);
            if let Some(x) = &executed {
                let sold = book.values.entry(x.sell.clone()).or_insert(0);
                *sold = sold.saturating_sub(usd_e6_of(&decision["in_usd_e6"]));
                *book.values.entry(x.buy.clone()).or_insert(0) += usd_e6_of(&decision["out_usd_e6"]);
            }
        }
        let mut d = decision.clone();
        if let Some(o) = d.as_object_mut() {
            o.remove("cost_e6");
            o.remove("in_usd_e6");
            o.remove("out_usd_e6");
        }
        out["decision"] = d;
    }

    // 5. The book, sealed to each viewer. Trade runs serve only the manager, to stay inside the output limit.
    let mut books = Map::new();
    let holdings: Vec<Value> = book.values.iter().filter(|(_, v)| **v > 0).map(|(a, v)| json!([short(a), v])).collect();
    let mut payload = json!({ "h": holdings, "n": book.nav, "p": price_e6, "t": now });
    if let Some(x) = &executed {
        payload["x"] = json!({ "a": x.address, "s": short(&x.sell), "b": short(&x.buy), "i": x.amount_in, "o": x.amount_out });
    }
    let bytes = payload.to_string();
    for v in input.viewers.iter().filter(|v| input.op != "trade" || v.role == "manager").take(3) {
        if let Ok(sealed) = boxes::seal_to(&v.pk, bytes.as_bytes()) {
            books.insert(v.pk.clone(), json!(sealed));
        }
    }
    if !books.is_empty() {
        out["books"] = Value::Object(books);
    }
    Ok(out)
}

fn settle_deposit(api: &Api, account: &str, d: &Deposit, now: u64) -> Result<Option<(u64, String)>, String> {
    let st = api.status(&d.deposit_address)?;
    let status = st["status"].as_str().unwrap_or("");
    match status {
        "SUCCESS" => {}
        "FAILED" | "REFUNDED" => return Err(format!("swap {status}")),
        _ => {
            if d.ts > 0 && now.saturating_sub(d.ts) > DEPOSIT_TTL_MS {
                return Err("no deposit arrived within a day".into());
            }
            return Ok(None);
        }
    }
    let q = &st["quoteResponse"];
    let req = &q["quoteRequest"];
    if req["recipient"] != account || req["recipientType"] != "CONFIDENTIAL_INTENTS" || req["destinationAsset"] != USDC {
        return Err("swap was not addressed to this fund".into());
    }
    let r = receipt::verify(q)?;
    let usdc: u64 = st["swapDetails"]["amountOut"].as_str().and_then(|s| s.parse().ok()).ok_or("no amount")?;
    Ok(Some((usdc, r.hash)))
}

fn mark(api: &Api, account: &str, asset: &str, amount: u128) -> Result<u64, String> {
    let q = api.quote(&QuoteSpec {
        dry: true, origin: asset, destination: USDC, amount: &amount.to_string(), slippage_bps: 100,
        deposit_type: "CONFIDENTIAL_INTENTS", recipient: account, recipient_type: "CONFIDENTIAL_INTENTS",
        refund_to: account, refund_type: "CONFIDENTIAL_INTENTS",
    }, clock::now_ms() + 600_000)?;
    receipt::verify(&q)?;
    q["quote"]["amountOut"].as_str().and_then(|s| s.parse().ok()).ok_or_else(|| "mark".into())
}

fn pay_out(api: &Api, account: &str, usdc_e6: u64, r: &Redemption) -> Result<(String, String), String> {
    let (recipient_type, destination) = match r.chain.as_str() {
        "near" => ("DESTINATION_CHAIN", USDC),
        "intents" => ("INTENTS", USDC),
        other => return Err(format!("chain {other} not supported")),
    };
    let q = api.quote(&QuoteSpec {
        dry: false, origin: USDC, destination, amount: &usdc_e6.to_string(), slippage_bps: 50,
        deposit_type: "CONFIDENTIAL_INTENTS", recipient: &r.to, recipient_type,
        refund_to: account, refund_type: "CONFIDENTIAL_INTENTS",
    }, clock::now_ms() + 600_000)?;
    let rec = receipt::verify(&q)?;
    let addr = q["quote"]["depositAddress"].as_str().ok_or("no deposit address")?.to_string();
    api.execute(&addr)?;
    Ok((rec.hash, addr))
}

fn judge(api: &Api, account: &str, book: &Book, p: &Proposal, aad: &[u8], executed: &mut Option<Executed>) -> Value {
    let reject = |rule: &str, detail: String| json!({ "status": "rejected", "rule": rule, "detail": trim(&detail, 80) });
    let held = *book.values.get(&p.sell).unwrap_or(&0);
    if p.amount.parse::<u128>().map(|a| a == 0).unwrap_or(true) {
        return reject("size", "amount is not a number".into());
    }
    if held == 0 {
        return reject("balance", format!("fund holds no {}", short(&p.sell)));
    }

    let spec = |dry: bool| QuoteSpec {
        dry, origin: &p.sell, destination: &p.buy, amount: &p.amount, slippage_bps: book.mandate.max_slippage_bps as u16,
        deposit_type: "CONFIDENTIAL_INTENTS", recipient: account, recipient_type: "CONFIDENTIAL_INTENTS",
        refund_to: account, refund_type: "CONFIDENTIAL_INTENTS",
    };
    let preview = match api.quote(&spec(true), clock::now_ms() + 600_000) {
        Ok(q) => q,
        Err(e) => return reject("quote", e),
    };
    if receipt::verify(&preview).is_err() {
        return reject("quote", "price quote is not signed by NEAR Intents".into());
    }
    let in_usd = usd_e6(&preview["quote"]["amountInUsd"]);
    let out_usd = usd_e6(&preview["quote"]["amountOutUsd"]);
    if in_usd > held {
        return reject("balance", format!("selling {} worth, fund holds {}", usd(in_usd), usd(held)));
    }
    if let Err(r) = book.check(&Trade { sell: &p.sell, buy: &p.buy, in_usd_e6: in_usd, out_usd_e6: out_usd }) {
        return reject(r.rule, r.detail);
    }

    // Allowed. Take a firm quote, re-check it, and only then sign.
    let firm = match api.quote(&spec(false), clock::now_ms() + 300_000) {
        Ok(q) => q,
        Err(e) => return json!({ "status": "failed", "rule": "quote", "detail": trim(&e, 80) }),
    };
    let rec = match receipt::verify(&firm) {
        Ok(r) => r,
        Err(e) => return json!({ "status": "failed", "rule": "quote", "detail": trim(&e, 80) }),
    };
    let firm_in = usd_e6(&firm["quote"]["amountInUsd"]);
    let firm_out = usd_e6(&firm["quote"]["amountOutUsd"]);
    if let Err(r) = book.check(&Trade { sell: &p.sell, buy: &p.buy, in_usd_e6: firm_in, out_usd_e6: firm_out }) {
        return reject(r.rule, r.detail);
    }
    let addr = firm["quote"]["depositAddress"].as_str().unwrap_or("").to_string();
    if let Err(e) = api.execute(&addr) {
        return json!({ "status": "failed", "rule": "execution", "detail": trim(&e, 80) });
    }
    let sealed = hex::decode(&addr).ok().and_then(|raw| host::seal(&raw, aad).ok()).unwrap_or_default();

    let started = clock::now_ms();
    let mut last = String::from("PROCESSING");
    while clock::now_ms() - started < SETTLE_WAIT_MS {
        if let Ok(st) = api.status(&addr) {
            last = st["status"].as_str().unwrap_or("").to_string();
            if matches!(last.as_str(), "SUCCESS" | "FAILED" | "REFUNDED") {
                break;
            }
        }
        std::thread::sleep(std::time::Duration::from_millis(3000));
    }
    if last == "FAILED" || last == "REFUNDED" {
        return json!({ "status": "failed", "rule": "settlement", "detail": format!("swap {last}"), "receipt": rec.hash, "signature": rec.signature, "sealed": sealed });
    }
    *executed = Some(Executed {
        address: addr,
        sell: p.sell.clone(),
        buy: p.buy.clone(),
        amount_in: firm["quote"]["amountIn"].as_str().unwrap_or("").into(),
        amount_out: firm["quote"]["amountOut"].as_str().unwrap_or("").into(),
    });
    json!({
        "status": "executed",
        "detail": if last == "SUCCESS" { "settled" } else { "settling" },
        "receipt": rec.hash,
        "signature": rec.signature,
        "sealed": sealed,
        "cost_e6": firm_in.saturating_sub(firm_out),
        "in_usd_e6": firm_in,
        "out_usd_e6": firm_out,
    })
}

fn usd_e6(v: &Value) -> u64 {
    v.as_str().and_then(|s| s.parse::<f64>().ok()).map(|f| (f * 1e6).round().max(0.0) as u64).unwrap_or(0)
}

fn usd_e6_of(v: &Value) -> u64 {
    v.as_u64().unwrap_or(0)
}

fn usd(e6: u64) -> String {
    format!("${}.{:02}", e6 / ONE as u64, (e6 % ONE as u64) / 10_000)
}

fn trim(s: &str, n: usize) -> String {
    s.chars().take(n).collect()
}
