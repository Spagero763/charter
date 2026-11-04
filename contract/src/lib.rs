use near_sdk::json_types::U128;
use near_sdk::serde_json::{self, json, Value};
use near_sdk::store::{LookupMap, LookupSet, Vector};
use near_sdk::{
    env, ext_contract, near, require, AccountId, BorshStorageKey, Gas, NearToken, PanicOnDefault,
    Promise, PromiseError,
};

mod shares;
#[cfg(test)]
mod tests;

const OUTLAYER: &str = "outlayer.near";
const RUN_GAS: Gas = Gas::from_tgas(120);
const CALLBACK_GAS: Gas = Gas::from_tgas(40);
const MIN_RUN_DEPOSIT: NearToken = NearToken::from_millinear(20);
const DAY_MS: u64 = 86_400_000;
const MAX_VIEWERS: usize = 3;
pub const ONE_SHARE: u128 = 1_000_000;

#[ext_contract(ext_outlayer)]
pub trait OutLayer {
    fn request_execution(
        &mut self,
        source: Value,
        resource_limits: Value,
        input_data: String,
        secrets_ref: Option<Value>,
        response_format: String,
        payer_account_id: Option<AccountId>,
    );
}

#[derive(BorshStorageKey)]
#[near]
enum Key {
    Balances,
    Log,
    Deposits,
    Redemptions,
    Used,
    Books,
}

#[near(serializers = [json, borsh])]
#[derive(Clone)]
pub struct Mandate {
    pub allowed: Vec<String>,
    pub stable: Vec<String>,
    pub max_position_bps: u16,
    pub min_stable_bps: u16,
    pub max_trade_bps: u16,
    pub max_slippage_bps: u16,
    pub max_trades_per_day: u16,
    pub drawdown_stop_bps: u16,
}

#[near(serializers = [json, borsh])]
#[derive(Clone)]
pub struct Guardian {
    pub url: String,
    pub hash: String,
}

#[near(serializers = [json, borsh])]
#[derive(Clone)]
pub struct Viewer {
    pub account: AccountId,
    pub pk: String,
    pub role: String,
    pub until: u64,
}

#[near(serializers = [json, borsh])]
#[derive(Clone)]
pub struct Entry {
    pub seq: u64,
    pub ts: u64,
    pub kind: String,
    pub run: u64,
    pub account: Option<AccountId>,
    pub rule: Option<String>,
    pub detail: Option<String>,
    pub receipt: Option<String>,
    pub signature: Option<String>,
    pub sealed: Option<String>,
    pub track: Option<String>,
    pub usdc_e6: Option<u64>,
    pub shares: Option<U128>,
    pub price_e6: u64,
    pub nav_e6: u64,
}

#[near(serializers = [json, borsh])]
#[derive(Clone)]
pub struct PendingDeposit {
    pub id: u64,
    pub account: AccountId,
    pub deposit_address: String,
    pub ts: u64,
}

#[near(serializers = [json, borsh])]
#[derive(Clone)]
pub struct PendingRedemption {
    pub id: u64,
    pub account: AccountId,
    pub shares: U128,
    pub chain: String,
    pub to: String,
    pub ts: u64,
}

#[near(serializers = [json, borsh])]
#[derive(Clone)]
pub struct Run {
    pub id: u64,
    pub op: String,
    pub payer: AccountId,
    pub ts: u64,
}

#[near(serializers = [json, borsh])]
#[derive(Clone)]
pub struct Book {
    pub sealed: String,
    pub ts: u64,
    pub run: u64,
}

#[near(contract_state)]
#[derive(PanicOnDefault)]
pub struct Charter {
    manager: AccountId,
    secrets_owner: AccountId,
    mandate: Mandate,
    guardian: Guardian,
    guardian_account: Option<String>,
    guardian_pk: Option<String>,
    name: String,
    symbol: String,
    viewers: Vec<Viewer>,
    books: LookupMap<String, Book>,

    balances: LookupMap<AccountId, u128>,
    total_shares: u128,

    nav_e6: u64,
    price_e6: u64,
    hwm_price_e6: u64,
    marked_at: u64,

    head: Vec<u8>,
    log: Vector<Entry>,

    deposits: Vector<PendingDeposit>,
    redemptions: Vector<PendingRedemption>,
    used: LookupSet<String>,
    next_id: u64,

    run: Option<Run>,
    next_run: u64,
    trade_day: u64,
    trades_today: u16,
    rejections: u64,
}

fn check_mandate(m: &Mandate) {
    require!(m.max_position_bps <= 10_000 && m.min_stable_bps <= 10_000, "bps");
    require!(!m.allowed.is_empty(), "mandate needs assets");
    require!(m.stable.iter().all(|s| m.allowed.contains(s)), "stable must be allowed");
}

fn check_pk(pk: &str) {
    require!(pk.len() == 64 && pk.bytes().all(|b| b.is_ascii_hexdigit()), "viewing key");
}

#[near]
impl Charter {
    #[init]
    pub fn new(
        manager: AccountId,
        manager_pk: String,
        secrets_owner: AccountId,
        mandate: Mandate,
        guardian: Guardian,
        name: String,
        symbol: String,
    ) -> Self {
        check_mandate(&mandate);
        check_pk(&manager_pk);
        require!(guardian.hash.len() == 64, "guardian hash");
        Self {
            viewers: vec![Viewer { account: manager.clone(), pk: manager_pk, role: "manager".into(), until: 0 }],
            manager,
            secrets_owner,
            mandate,
            guardian,
            guardian_account: None,
            guardian_pk: None,
            name,
            symbol,
            books: LookupMap::new(Key::Books),
            balances: LookupMap::new(Key::Balances),
            total_shares: 0,
            nav_e6: 0,
            price_e6: ONE_SHARE as u64,
            hwm_price_e6: ONE_SHARE as u64,
            marked_at: 0,
            head: vec![0u8; 32],
            log: Vector::new(Key::Log),
            deposits: Vector::new(Key::Deposits),
            redemptions: Vector::new(Key::Redemptions),
            used: LookupSet::new(Key::Used),
            next_id: 1,
            run: None,
            next_run: 1,
            trade_day: 0,
            trades_today: 0,
            rejections: 0,
        }
    }

    // ---- manager ----

    // A proposal travels sealed to the guardian's key. Nothing about the intended trade is public.
    #[payable]
    pub fn propose(&mut self, sealed: String) -> Promise {
        require!(env::predecessor_account_id() == self.manager, "manager only");
        require!(sealed.len() >= 80 && sealed.len() <= 2000, "sealed proposal");
        self.roll_day();
        self.start_run("trade", Some(sealed))
    }

    // Only before the first depositor is in. After that the fund's rules and its guardian are fixed for good.
    pub fn set_terms(&mut self, mandate: Option<Mandate>, guardian: Option<Guardian>) {
        require!(env::predecessor_account_id() == self.manager, "manager only");
        require!(self.total_shares == 0, "terms are locked once the fund has depositors");
        if let Some(m) = mandate {
            check_mandate(&m);
            self.mandate = m;
        }
        if let Some(g) = guardian {
            require!(g.hash.len() == 64, "guardian hash");
            self.guardian = g;
            self.guardian_account = None;
            self.guardian_pk = None;
        }
    }

    // A viewing grant: the guardian seals the book to this key on every settle run until the deadline.
    pub fn grant_view(&mut self, account: AccountId, pk: String, until: u64) {
        require!(env::predecessor_account_id() == self.manager, "manager only");
        check_pk(&pk);
        require!(until > env::block_timestamp_ms(), "grant is already expired");
        self.viewers.retain(|v| v.role == "manager" || (v.pk != pk && v.until > env::block_timestamp_ms()));
        require!(self.viewers.len() < MAX_VIEWERS, "too many viewers");
        self.viewers.push(Viewer { account, pk, role: "auditor".into(), until });
    }

    pub fn revoke_view(&mut self, pk: String) {
        require!(env::predecessor_account_id() == self.manager, "manager only");
        self.viewers.retain(|v| v.role == "manager" || v.pk != pk);
        self.books.remove(&pk);
    }

    // ---- depositors ----

    pub fn register_deposit(&mut self, deposit_address: String) -> u64 {
        require!(self.guardian_account.is_some(), "fund not open yet");
        require!(
            deposit_address.len() == 64 && deposit_address.bytes().all(|b| b.is_ascii_hexdigit()),
            "deposit address"
        );
        require!(self.used.insert(deposit_address.clone()), "deposit address already registered");
        let id = self.next_id;
        self.next_id += 1;
        self.deposits.push(PendingDeposit {
            id,
            account: env::predecessor_account_id(),
            deposit_address,
            ts: env::block_timestamp_ms(),
        });
        id
    }

    pub fn redeem(&mut self, shares: U128, chain: Option<String>, to: Option<String>) -> u64 {
        let account = env::predecessor_account_id();
        let amount: u128 = shares.into();
        require!(amount > 0, "shares");
        let bal = self.balances.get(&account).copied().unwrap_or(0);
        require!(bal >= amount, "not enough shares");
        self.balances.insert(account.clone(), bal - amount);
        let id = self.next_id;
        self.next_id += 1;
        self.redemptions.push(PendingRedemption {
            id,
            account: account.clone(),
            shares,
            chain: chain.unwrap_or_else(|| "near".into()),
            to: to.unwrap_or_else(|| account.to_string()),
            ts: env::block_timestamp_ms(),
        });
        id
    }

    #[payable]
    pub fn settle(&mut self) -> Promise {
        self.start_run("settle", None)
    }

    // ---- guardian callback ----

    #[private]
    pub fn on_guardian(&mut self, run_id: u64, #[callback_result] result: Result<Value, PromiseError>) {
        let run = match self.run.take() {
            Some(r) if r.id == run_id => r,
            _ => env::panic_str("no such run"),
        };
        let output = match result {
            Ok(Value::String(s)) => serde_json::from_str::<Value>(&s).unwrap_or(Value::Null),
            Ok(v) => v,
            Err(_) => Value::Null,
        };
        // OutLayer hands back the guardian's JSON either bare or wrapped in {success, result, error}.
        let res = if output.get("success").is_some() {
            if output["success"].as_bool().unwrap_or(false) { output["result"].clone() } else { Value::Null }
        } else if output.get("account").is_some() {
            output.clone()
        } else {
            Value::Null
        };
        if res.is_null() {
            let err = output["error"].as_str().unwrap_or("guardian run failed").to_string();
            self.record(&run, "failed", None, Some(err), None, None);
            return;
        }
        self.apply(&run, &res);
    }

    // ---- views ----

    pub fn get_fund(&self) -> Value {
        json!({
            "name": self.name,
            "symbol": self.symbol,
            "manager": self.manager,
            "mandate": self.mandate,
            "guardian": self.guardian,
            "guardian_account": self.guardian_account,
            "guardian_pk": self.guardian_pk,
            "viewers": self.viewers,
            "total_shares": U128(self.total_shares),
            "nav_e6": self.nav_e6,
            "price_e6": self.price_e6,
            "hwm_price_e6": self.hwm_price_e6,
            "marked_at": self.marked_at,
            "head": hex(&self.head),
            "entries": self.log.len(),
            "rejections": self.rejections,
            "trades_today": self.trades_today,
            "run": self.run,
            "pending_deposits": self.deposits.len(),
            "pending_redemptions": self.redemptions.len(),
        })
    }

    pub fn get_log(&self, from: Option<u32>, limit: Option<u32>) -> Vec<Entry> {
        let len = self.log.len();
        let limit = limit.unwrap_or(50).min(200);
        let end = from.map(|f| f.min(len)).unwrap_or(len);
        let start = end.saturating_sub(limit);
        (start..end).rev().filter_map(|i| self.log.get(i).cloned()).collect()
    }

    pub fn get_pending(&self) -> Value {
        json!({
            "deposits": self.deposits.iter().collect::<Vec<_>>(),
            "redemptions": self.redemptions.iter().collect::<Vec<_>>(),
            "run": self.run,
        })
    }

    pub fn get_book(&self, pk: String) -> Option<Book> {
        self.books.get(&pk).cloned()
    }

    // ---- internals ----

    fn active_viewers(&self) -> Vec<Value> {
        let now = env::block_timestamp_ms();
        self.viewers
            .iter()
            .filter(|v| v.role == "manager" || v.until > now)
            .map(|v| json!({ "pk": v.pk, "role": v.role }))
            .collect()
    }

    fn start_run(&mut self, op: &str, proposal: Option<String>) -> Promise {
        require!(self.run.is_none(), "guardian is busy");
        let deposit = env::attached_deposit();
        require!(deposit >= MIN_RUN_DEPOSIT, "attach at least 0.02 NEAR for the guardian run");
        let payer = env::predecessor_account_id();
        let id = self.next_run;
        self.next_run += 1;

        let input = json!({
            "op": op,
            "run": id,
            "fund": {
                "contract": env::current_account_id(),
                "mandate": self.mandate,
                "total_shares": self.total_shares.to_string(),
                "hwm_price_e6": self.hwm_price_e6,
                "trades_today": self.trades_today,
            },
            "proposal": proposal,
            "deposits": self.deposits.iter().map(|d| json!({ "id": d.id, "deposit_address": d.deposit_address, "ts": d.ts })).collect::<Vec<_>>(),
            "redemptions": self.redemptions.iter().map(|r| json!({ "id": r.id, "shares": r.shares.0.to_string(), "chain": r.chain, "to": r.to })).collect::<Vec<_>>(),
            "viewers": self.active_viewers(),
            "need_pk": self.guardian_pk.is_none(),
        });
        self.run = Some(Run { id, op: op.into(), payer: payer.clone(), ts: env::block_timestamp_ms() });

        let source = json!({ "WasmUrl": { "url": self.guardian.url, "hash": self.guardian.hash, "build_target": "wasm32-wasip2" } });
        let limits = json!({ "max_instructions": 20_000_000_000u64, "max_memory_mb": 128, "max_execution_seconds": 90 });
        let secrets = json!({ "profile": "charter", "account_id": self.secrets_owner });

        ext_outlayer::ext(OUTLAYER.parse().unwrap())
            .with_attached_deposit(deposit)
            .with_static_gas(RUN_GAS)
            .request_execution(source, limits, input.to_string(), Some(secrets), "Json".into(), Some(payer))
            .then(Self::ext(env::current_account_id()).with_static_gas(CALLBACK_GAS).on_guardian(id))
    }

    fn apply(&mut self, run: &Run, res: &Value) {
        if self.guardian_account.is_none() {
            if let Some(a) = res["account"].as_str() {
                self.guardian_account = Some(a.to_string());
            }
        }
        if let Some(pk) = res["enc_pk"].as_str() {
            if pk.len() == 64 {
                self.guardian_pk = Some(pk.to_string());
            }
        }
        let price = res["price_e6"].as_u64().unwrap_or(self.price_e6).max(1);
        let nav = res["nav_e6"].as_u64().unwrap_or(self.nav_e6);
        self.price_e6 = price;
        self.nav_e6 = nav;
        self.marked_at = env::block_timestamp_ms();
        if price > self.hwm_price_e6 {
            self.hwm_price_e6 = price;
        }

        if let Some(items) = res["deposits"].as_array() {
            for item in items {
                let id = item["id"].as_u64().unwrap_or(0);
                let Some(idx) = (0..self.deposits.len()).find(|i| self.deposits[*i].id == id) else { continue };
                let pending = self.deposits.swap_remove(idx);
                let status = item["status"].as_str().unwrap_or("");
                if status == "credited" {
                    let usdc = item["usdc_e6"].as_u64().unwrap_or(0);
                    let minted = (usdc as u128) * ONE_SHARE / (price as u128);
                    let bal = self.balances.get(&pending.account).copied().unwrap_or(0);
                    self.balances.insert(pending.account.clone(), bal + minted);
                    self.total_shares += minted;
                    self.record_with(run, "deposit", Some(pending.account), None, None, item, Some(usdc), Some(minted));
                } else if status == "dropped" {
                    let detail = item["detail"].as_str().map(|s| s.to_string());
                    self.record(run, "deposit_dropped", Some(pending.account), detail, None, None);
                } else {
                    self.deposits.push(pending);
                }
            }
        }

        if let Some(items) = res["redemptions"].as_array() {
            for item in items {
                let id = item["id"].as_u64().unwrap_or(0);
                let Some(idx) = (0..self.redemptions.len()).find(|i| self.redemptions[*i].id == id) else { continue };
                let pending = self.redemptions.swap_remove(idx);
                let status = item["status"].as_str().unwrap_or("");
                let shares: u128 = pending.shares.into();
                if status == "paid" {
                    let usdc = item["usdc_e6"].as_u64().unwrap_or(0);
                    self.total_shares = self.total_shares.saturating_sub(shares);
                    self.record_with(run, "redeem", Some(pending.account), None, None, item, Some(usdc), Some(shares));
                } else if status == "dropped" {
                    let bal = self.balances.get(&pending.account).copied().unwrap_or(0);
                    self.balances.insert(pending.account.clone(), bal + shares);
                    let detail = item["detail"].as_str().map(|s| s.to_string());
                    self.record(run, "redeem_dropped", Some(pending.account), detail, None, None);
                } else {
                    self.redemptions.push(pending);
                }
            }
        }

        if run.op == "trade" {
            let d = &res["decision"];
            let status = d["status"].as_str().unwrap_or("failed");
            let rule = d["rule"].as_str().map(|s| s.to_string());
            let detail = d["detail"].as_str().map(|s| s.to_string());
            match status {
                "executed" => {
                    self.roll_day();
                    self.trades_today += 1;
                    self.record_with(run, "trade", None, detail, None, d, None, None);
                }
                "rejected" => {
                    self.rejections += 1;
                    self.record(run, "rejected", None, detail, rule, None);
                }
                _ => {
                    self.record(run, "failed", None, detail, rule, None);
                }
            }
        } else {
            self.record(run, "mark", None, None, None, None);
        }

        if let Some(books) = res["books"].as_object() {
            let ts = env::block_timestamp_ms();
            for (pk, sealed) in books {
                if let Some(s) = sealed.as_str() {
                    if self.viewers.iter().any(|v| &v.pk == pk) {
                        self.books.insert(pk.clone(), Book { sealed: s.to_string(), ts, run: run.id });
                    }
                }
            }
        }
    }

    fn record(&mut self, run: &Run, kind: &str, account: Option<AccountId>, detail: Option<String>, rule: Option<String>, receipt: Option<String>) {
        let entry = Entry {
            seq: self.log.len() as u64,
            ts: env::block_timestamp_ms(),
            kind: kind.into(),
            run: run.id,
            account,
            rule,
            detail,
            receipt,
            signature: None,
            sealed: None,
            track: None,
            usdc_e6: None,
            shares: None,
            price_e6: self.price_e6,
            nav_e6: self.nav_e6,
        };
        self.append(entry);
    }

    #[allow(clippy::too_many_arguments)]
    fn record_with(&mut self, run: &Run, kind: &str, account: Option<AccountId>, detail: Option<String>, rule: Option<String>, item: &Value, usdc_e6: Option<u64>, shares: Option<u128>) {
        let entry = Entry {
            seq: self.log.len() as u64,
            ts: env::block_timestamp_ms(),
            kind: kind.into(),
            run: run.id,
            account,
            rule,
            detail,
            receipt: item["receipt"].as_str().map(|s| s.to_string()),
            signature: item["signature"].as_str().map(|s| s.to_string()),
            sealed: item["sealed"].as_str().filter(|s| !s.is_empty()).map(|s| s.to_string()),
            track: item["track"].as_str().map(|s| s.to_string()),
            usdc_e6,
            shares: shares.map(U128),
            price_e6: self.price_e6,
            nav_e6: self.nav_e6,
        };
        self.append(entry);
    }

    fn append(&mut self, entry: Entry) {
        let leaf = env::sha256(serde_json::to_string(&entry).unwrap().as_bytes());
        let mut buf = self.head.clone();
        buf.extend_from_slice(&leaf);
        self.head = env::sha256(&buf);
        env::log_str(&json!({ "standard": "charter", "version": "1.0.0", "event": entry.kind, "data": { "seq": entry.seq, "run": entry.run, "head": hex(&self.head) } }).to_string());
        self.log.push(entry);
    }

    fn roll_day(&mut self) {
        let day = env::block_timestamp_ms() / DAY_MS;
        if day != self.trade_day {
            self.trade_day = day;
            self.trades_today = 0;
        }
    }
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
