const date = value => value ? Date.parse(value) : NaN;
export const getTrialInfo = (user = {}, now = Date.now()) => {
  const trial = user?.trial || {};
  const start = date(trial.startsAt);
  const end = date(trial.endsAt);
  const valid = trial.granted === true && Number.isFinite(start) && Number.isFinite(end) && end > start;
  const active = valid && trial.status === 'active' && start <= now && now < end;
  return { active, expired: valid && now >= end, startsAt: valid ? trial.startsAt : '', endsAt: valid ? trial.endsAt : '',
    daysRemaining: active ? Math.ceil((end - now) / 86400000) : 0,
    dailyDownloadLimit: Number.isSafeInteger(trial.dailyDownloadLimit) && trial.dailyDownloadLimit > 0 ? trial.dailyDownloadLimit : 0 };
};
