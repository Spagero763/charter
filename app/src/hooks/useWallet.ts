import { useCallback, useEffect, useState } from "react";
import { accountId as readAccount, signOut as doSignOut, wallet } from "../lib/wallet";

export function useWallet() {
  const [account, setAccount] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let sub: { unsubscribe(): void } | undefined;
    wallet().then(({ selector }) => {
      sub = selector.store.observable.subscribe((state) => {
        setAccount(state.accounts.find((a) => a.active)?.accountId ?? state.accounts[0]?.accountId ?? null);
      });
      readAccount().then((a) => {
        setAccount(a);
        setReady(true);
      });
    });
    return () => sub?.unsubscribe();
  }, []);

  const connect = useCallback(async () => {
    const { modal } = await wallet();
    modal.show();
  }, []);

  const disconnect = useCallback(async () => {
    await doSignOut();
    setAccount(null);
  }, []);

  return { account, ready, connect, disconnect };
}
