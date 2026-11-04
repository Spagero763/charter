use crate::*;
use near_sdk::serde_json::json;
use near_sdk::test_utils::{accounts, VMContextBuilder};
use near_sdk::testing_env;

const USDC: &str = "nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1";
const PK: &str = "8ad93a8f2b6e74e7d11c61ffac17b138c07348837b97c2b8316fadf577e6a24b";
const HASH: &str = "c4c1da1445b8bffeb2ec18b47b03fd66315a979d6ce863ba6215d0427d97bed4";

fn mandate() -> Mandate {
    Mandate {
        allowed: vec!["nep141:wrap.near".into(), USDC.into()],
        stable: vec![USDC.into()],
        max_position_bps: 4000,
        min_stable_bps: 2000,
        max_trade_bps: 2500,
        max_slippage_bps: 100,
        max_trades_per_day: 4,
        drawdown_stop_bps: 1500,
    }
}

fn ctx(predecessor: AccountId) -> VMContextBuilder {
    let mut b = VMContextBuilder::new();
    b.current_account_id("fund.near".parse().unwrap()).predecessor_account_id(predecessor).block_timestamp(1_700_000_000_000_000_000);
    b
}

fn fund() -> Charter {
    testing_env!(ctx(accounts(0)).build());
    Charter::new(accounts(0), PK.into(), accounts(0), mandate(), Guardian { url: "https://x/y.wasm".into(), hash: HASH.into() }, "Fund".into(), "F".into())
}

fn run(id: u64, op: &str) -> Run {
    Run { id, op: op.into(), payer: accounts(0), ts: 0 }
}

#[test]
fn first_run_records_the_guardian_identity_and_marks() {
    let mut f = fund();
    f.apply(&run(1, "settle"), &json!({ "account": "f55e", "enc_pk": PK, "price_e6": 1_000_000, "nav_e6": 0 }));
    assert_eq!(f.guardian_account.as_deref(), Some("f55e"));
    assert_eq!(f.guardian_pk.as_deref(), Some(PK));
    assert_eq!(f.log.len(), 1);
    assert_eq!(f.log.get(0).unwrap().kind, "mark");
}

#[test]
fn deposits_mint_shares_at_the_run_price() {
    let mut f = fund();
    f.guardian_account = Some("f55e".into());
    testing_env!(ctx(accounts(1)).build());
    let id = f.register_deposit("a".repeat(64));
    testing_env!(ctx(accounts(0)).build());
    f.apply(&run(2, "settle"), &json!({
        "account": "f55e", "price_e6": 1_250_000, "nav_e6": 5_000_000,
        "deposits": [{ "id": id, "status": "credited", "usdc_e6": 5_000_000, "receipt": "ab" }],
    }));
    assert_eq!(f.ft_balance_of(accounts(1)).0, 4_000_000);
    assert_eq!(f.total_shares, 4_000_000);
    assert_eq!(f.deposits.len(), 0);
    assert_eq!(f.log.get(0).unwrap().kind, "deposit");
    assert_eq!(f.log.get(0).unwrap().receipt.as_deref(), Some("ab"));
}

#[test]
fn a_deposit_address_can_only_be_registered_once() {
    let mut f = fund();
    f.guardian_account = Some("f55e".into());
    testing_env!(ctx(accounts(1)).build());
    f.register_deposit("b".repeat(64));
    let dup = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| f.register_deposit("b".repeat(64))));
    assert!(dup.is_err());
}

#[test]
fn redemptions_lock_shares_and_burn_when_paid() {
    let mut f = fund();
    f.balances.insert(accounts(1), 3_000_000);
    f.total_shares = 3_000_000;
    testing_env!(ctx(accounts(1)).build());
    let id = f.redeem(U128(1_000_000), None, None);
    assert_eq!(f.ft_balance_of(accounts(1)).0, 2_000_000);
    testing_env!(ctx(accounts(0)).build());
    f.apply(&run(3, "settle"), &json!({
        "account": "f55e", "price_e6": 1_000_000, "nav_e6": 2_000_000,
        "redemptions": [{ "id": id, "status": "paid", "usdc_e6": 1_000_000, "track": "cd" }],
    }));
    assert_eq!(f.total_shares, 2_000_000);
    assert_eq!(f.log.get(0).unwrap().track.as_deref(), Some("cd"));
}

#[test]
fn a_dropped_redemption_returns_the_shares() {
    let mut f = fund();
    f.balances.insert(accounts(1), 3_000_000);
    f.total_shares = 3_000_000;
    testing_env!(ctx(accounts(1)).build());
    let id = f.redeem(U128(1_000_000), None, None);
    testing_env!(ctx(accounts(0)).build());
    f.apply(&run(4, "settle"), &json!({ "account": "f55e", "price_e6": 1_000_000, "nav_e6": 3_000_000, "redemptions": [{ "id": id, "status": "dropped", "detail": "x" }] }));
    assert_eq!(f.ft_balance_of(accounts(1)).0, 3_000_000);
    assert_eq!(f.total_shares, 3_000_000);
}

#[test]
fn rejections_are_counted_and_trades_roll_the_day() {
    let mut f = fund();
    f.apply(&run(5, "trade"), &json!({ "account": "f55e", "price_e6": 1_000_000, "nav_e6": 4_000_000, "decision": { "status": "rejected", "rule": "max_trade_size", "detail": "too big" } }));
    assert_eq!(f.rejections, 1);
    assert_eq!(f.log.get(0).unwrap().rule.as_deref(), Some("max_trade_size"));
    f.apply(&run(6, "trade"), &json!({ "account": "f55e", "price_e6": 1_000_000, "nav_e6": 3_990_000, "decision": { "status": "executed", "detail": "settled", "receipt": "ef", "signature": "ed25519:s", "sealed": "zz" } }));
    assert_eq!(f.trades_today, 1);
    let e = f.log.get(1).unwrap();
    assert_eq!(e.kind, "trade");
    assert_eq!(e.sealed.as_deref(), Some("zz"));
}

#[test]
fn the_log_head_chains_every_entry() {
    let mut f = fund();
    let h0 = f.head.clone();
    f.apply(&run(7, "settle"), &json!({ "account": "f55e", "price_e6": 1_000_000, "nav_e6": 0 }));
    let h1 = f.head.clone();
    f.apply(&run(8, "settle"), &json!({ "account": "f55e", "price_e6": 1_000_000, "nav_e6": 0 }));
    assert_ne!(h0, h1);
    assert_ne!(h1, f.head);
    assert_eq!(f.head.len(), 32);
}

#[test]
fn books_are_kept_only_for_granted_viewers() {
    let mut f = fund();
    testing_env!(ctx(accounts(0)).block_timestamp(1_000_000_000).build());
    f.grant_view(accounts(2), "1".repeat(64), 2_000);
    f.apply(&run(9, "settle"), &json!({ "account": "f55e", "price_e6": 1_000_000, "nav_e6": 0, "books": { PK: "m", "1111111111111111111111111111111111111111111111111111111111111111": "a", "2222222222222222222222222222222222222222222222222222222222222222": "s" } }));
    assert!(f.get_book(PK.into()).is_some());
    assert!(f.get_book("1".repeat(64)).is_some());
    assert!(f.get_book("2".repeat(64)).is_none());
    f.revoke_view("1".repeat(64));
    assert!(f.get_book("1".repeat(64)).is_none());
}

#[test]
fn terms_lock_once_there_are_depositors() {
    let mut f = fund();
    f.set_terms(Some(mandate()), None);
    f.total_shares = 1;
    let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| f.set_terms(Some(mandate()), None)));
    assert!(r.is_err());
}

#[test]
fn the_high_water_mark_only_rises() {
    let mut f = fund();
    f.apply(&run(10, "settle"), &json!({ "account": "f55e", "price_e6": 1_200_000, "nav_e6": 0 }));
    f.apply(&run(11, "settle"), &json!({ "account": "f55e", "price_e6": 900_000, "nav_e6": 0 }));
    assert_eq!(f.hwm_price_e6, 1_200_000);
    assert_eq!(f.price_e6, 900_000);
}
