import { useEffect, useState } from 'react';

/*
 * The member's real points balance: the Reward ledger the member area's header, dashboard and Rewards page show
 * (GET /api/v1/me/points). The member area gives it as window.MHO_HOST.balance and fires 'mho:balance' when it
 * changes. Profiles are only one way to earn (surveys, referrals and social follows also pay), so a total added up
 * here from finished profiles alone showed a different number from the header (issue #111). On a stand-alone page
 * there is no host balance, and the package's own total is shown as before.
 */
export function hostBalance() {
  if (typeof window === 'undefined') return null;
  const b = Number(window.MHO_HOST?.balance);
  return window.MHO_HOST && window.MHO_HOST.balance !== undefined && window.MHO_HOST.balance !== null && Number.isFinite(b) ? b : null;
}

/** points to show in the wallet: the host's balance when embedded in the member area, else `own` */
export function useWallet(own) {
  const [b, setB] = useState(hostBalance);
  useEffect(() => {
    const on = () => setB(hostBalance());
    on();
    window.addEventListener('mho:balance', on);
    return () => window.removeEventListener('mho:balance', on);
  }, []);
  return b ?? own;
}
