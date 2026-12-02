import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { createTrialExpiryWatcher } from '../services/trialExpiry';

export default function useTrialExpiry(user, navigation) {
  const latest = useRef(user); latest.current = user;
  const watcher = useRef(null);
  useEffect(() => {
    const service = createTrialExpiryWatcher({ getUser: () => latest.current, onExpire: () => navigation.navigate('Subscription', { trialExpired: true }) });
    watcher.current = service;
    service.update();
    const listener = AppState.addEventListener('change', state => { if (state === 'active') service.update(); });
    return () => { service.close(); listener.remove(); watcher.current = null; };
  }, [navigation]);
  useEffect(() => { watcher.current?.update(); }, [user]);
}
