import { getTrialInfo } from '../utils/trialInfo';
import { getSubscriptionInfo } from '../utils/subscriptionInfo';

export const createTrialExpiryWatcher = ({ getUser, onExpire, now = Date.now, schedule = setTimeout, cancel = clearTimeout }) => {
  let owner = '', notified = '', timer = null, closed = false;
  const clear = () => { if (timer !== null) cancel(timer); timer = null; };
  const update = () => {
    if (closed) return;
    clear();
    const user = getUser() || {};
    const currentOwner = String(user._id || user.id || user.userId || '');
    if (currentOwner !== owner) { owner = currentOwner; notified = ''; }
    const trial = getTrialInfo(user, now());
    const membership = getSubscriptionInfo(user);
    if (!owner || (membership.active && !membership.isTrial)) return;
    if (trial.active) {
      timer = schedule(update, Math.min(2147483647, Math.max(1, Date.parse(trial.endsAt) - now())));
    } else if (trial.expired && notified !== trial.endsAt) {
      notified = trial.endsAt; onExpire();
    }
  };
  return { update, close() { closed = true; clear(); } };
};
