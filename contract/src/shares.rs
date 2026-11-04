use crate::{Charter, CharterExt};
use near_sdk::json_types::U128;
use near_sdk::serde_json::{json, Value};
use near_sdk::{env, near, require, AccountId};

#[near]
impl Charter {
    pub fn ft_total_supply(&self) -> U128 {
        U128(self.total_shares)
    }

    pub fn ft_balance_of(&self, account_id: AccountId) -> U128 {
        U128(self.balances.get(&account_id).copied().unwrap_or(0))
    }

    #[payable]
    pub fn ft_transfer(&mut self, receiver_id: AccountId, amount: U128, memo: Option<String>) {
        require!(env::attached_deposit().as_yoctonear() == 1, "attach exactly 1 yoctoNEAR");
        let sender = env::predecessor_account_id();
        let amount: u128 = amount.into();
        require!(amount > 0 && sender != receiver_id, "transfer");
        let from = self.balances.get(&sender).copied().unwrap_or(0);
        require!(from >= amount, "not enough shares");
        self.balances.insert(sender.clone(), from - amount);
        let to = self.balances.get(&receiver_id).copied().unwrap_or(0);
        self.balances.insert(receiver_id.clone(), to + amount);
        env::log_str(&json!({ "standard": "nep141", "version": "1.0.0", "event": "ft_transfer", "data": [{ "old_owner_id": sender, "new_owner_id": receiver_id, "amount": amount.to_string(), "memo": memo }] }).to_string());
    }

    pub fn ft_metadata(&self) -> Value {
        json!({
            "spec": "ft-1.0.0",
            "name": self.name,
            "symbol": self.symbol,
            "icon": null,
            "reference": null,
            "reference_hash": null,
            "decimals": 6,
        })
    }

    #[payable]
    pub fn storage_deposit(&mut self, account_id: Option<AccountId>, registration_only: Option<bool>) -> Value {
        let _ = registration_only;
        let account = account_id.unwrap_or_else(env::predecessor_account_id);
        if !self.balances.contains_key(&account) {
            self.balances.insert(account, 0);
        }
        let refund = env::attached_deposit();
        if refund.as_yoctonear() > 0 {
            let _ = near_sdk::Promise::new(env::predecessor_account_id()).transfer(refund);
        }
        json!({ "total": "0", "available": "0" })
    }

    pub fn storage_balance_of(&self, account_id: AccountId) -> Option<Value> {
        self.balances.contains_key(&account_id).then(|| json!({ "total": "0", "available": "0" }))
    }

    pub fn storage_balance_bounds(&self) -> Value {
        json!({ "min": "0", "max": "0" })
    }
}
