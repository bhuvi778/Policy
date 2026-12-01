import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '../context/AuthContext';
import { Colors } from '../theme/colors';
import { getSubscriptionInfo } from '../services/appData';
import { getAppleBillingCatalog, prepareApplePurchase, verifyApplePurchase } from '../services/api';
import { createAppleBilling } from '../services/appleBilling';

export default function AppleMembershipScreen({ navigation, route }) {
  const { user, token, refreshProfile, handleUnauthorized } = useAuth();
  const insets = useSafeAreaInsets();
  const client = useRef(null);
  const ownerId = String(user?._id || user?.id || user?.userId || '');
  const latestOwner = useRef(ownerId); latestOwner.current = ownerId;
  const latestToken = useRef(token); latestToken.current = token;
  const [state, setState] = useState({ plans: [], busy: true, phase: 'loading', message: 'Loading membership plans…' });
  const [selected, setSelected] = useState('');
  const [attempt, setAttempt] = useState(0);
  const membership = getSubscriptionInfo(user);
  useEffect(() => {
    let alive = true;
    setSelected('');
    try {
      const native = require('react-native-iap');
      const service = createAppleBilling({ native, api: { getAppleBillingCatalog, prepareApplePurchase, verifyApplePurchase }, user, token, refreshProfile, handleUnauthorized,
        isCurrent: () => alive && latestToken.current === token && latestOwner.current === ownerId,
        onState: update => { if (alive) setState(previous => ({ ...previous, ...update })); },
      });
      client.current = service;
      service.start().then(plans => { if (alive && plans.length) setSelected(current => plans.some(p => p.productId === current) ? current : plans[0].productId); });
    } catch (_) { setState({ plans: [], busy: false, phase: 'error', message: 'The App Store could not be loaded. Please try again.' }); }
    return () => { alive = false; client.current?.close(); client.current = null; };
  }, [token, ownerId, attempt]);
  const continueInApp = () => navigation.reset({ index: 0, routes: [{ name: route?.params?.fromRegistration ? 'Onboarding' : 'Home' }] });
  const refresh = useCallback(async () => {
    setState(previous => ({ ...previous, busy: true }));
    try {
      const profile = await refreshProfile({ force: true, membershipOnly: true });
      setState(previous => ({ ...previous, busy: false, message: getSubscriptionInfo(profile).active ? 'Your membership is active.' : 'No active membership was confirmed. You can restore an existing purchase.' }));
    } catch (_) { setState(previous => ({ ...previous, message: 'Membership status could not be refreshed. Please try again.' })); }
    finally { setState(previous => ({ ...previous, busy: false })); }
  }, [refreshProfile]);
  const openManage = () => Linking.openURL('https://apps.apple.com/account/subscriptions').catch(() => setState(previous => ({ ...previous, message: 'Open Settings → Apple Account → Subscriptions to manage your plan.' })));
  return <View style={[styles.root, { paddingTop: insets.top }]}>
    <View style={styles.header}><TouchableOpacity onPress={continueInApp}><Text style={styles.back}>Back</Text></TouchableOpacity><Text style={styles.headerTitle}>Membership Plans</Text></View>
    <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}>
      <Text style={styles.title}>Marketing tools for your business</Text>
      <Text style={styles.body}>Subscriptions unlock digital marketing content and app tools. They do not purchase insurance or financial products.</Text>
      <Text style={styles.current}>{membership.name}{membership.validTill ? ` · Valid until ${new Date(membership.validTill).toLocaleDateString()}` : ''}</Text>
      {state.busy ? <ActivityIndicator color={Colors.primary} style={styles.space} /> : null}
      {state.message ? <Text accessibilityRole="alert" style={styles.notice}>{state.message}</Text> : null}
      {state.plans.map(plan => <TouchableOpacity key={plan.productId} onPress={() => setSelected(plan.productId)} disabled={state.busy}
        style={[styles.plan, selected === plan.productId && styles.selected]} accessibilityRole="radio" accessibilityState={{ checked: selected === plan.productId }}>
        <Text style={styles.planTitle}>{plan.product.displayName || plan.product.displayNameIOS || plan.name}</Text>
        <Text style={styles.price}>{plan.priceLabel} / {plan.periodLabel}</Text>
        <Text style={styles.body}>{plan.product.description}</Text>
        {(plan.categories || []).map(category => <Text key={category.id} style={styles.body}>Includes {category.name}</Text>)}
        {(plan.features || []).slice(0, 4).map((feature, i) => <Text key={i} style={styles.body}>• {feature}</Text>)}
      </TouchableOpacity>)}
      <TouchableOpacity style={styles.primary} disabled={state.busy} onPress={() => selected ? client.current?.buy(selected) : setAttempt(value => value + 1)}>
        <Text style={styles.primaryText}>{selected ? 'Buy Now with Apple' : 'Reload Plans'}</Text>
      </TouchableOpacity>
      <TouchableOpacity disabled={state.busy || !state.canRestore} style={styles.secondary} onPress={() => client.current?.restore()}><Text style={styles.link}>Restore Purchases</Text></TouchableOpacity>
      <TouchableOpacity disabled={state.busy} style={styles.secondary} onPress={refresh}><Text style={styles.link}>Refresh Membership</Text></TouchableOpacity>
      <TouchableOpacity style={styles.secondary} onPress={openManage}><Text style={styles.link}>Manage Apple Subscriptions</Text></TouchableOpacity>
      <Text style={styles.body}>Payment is charged to your Apple Account after confirmation. Subscriptions renew automatically unless cancelled at least 24 hours before the current period ends. Manage or cancel in your Apple Account settings. Prices and any trial terms are shown by Apple before confirmation.</Text>
      <View style={styles.legal}><TouchableOpacity onPress={() => navigation.navigate('Terms')}><Text style={styles.link}>Terms</Text></TouchableOpacity><TouchableOpacity onPress={() => navigation.navigate('Privacy')}><Text style={styles.link}>Privacy</Text></TouchableOpacity></View>
      <TouchableOpacity onPress={() => Linking.openURL('https://www.apple.com/legal/internet-services/itunes/dev/stdeula/').catch(() => setState(previous => ({ ...previous, message: 'The license agreement could not be opened. Please check your connection.' })))}><Text style={styles.link}>Apple Standard License Agreement</Text></TouchableOpacity>
      <TouchableOpacity style={styles.secondary} onPress={continueInApp}><Text style={styles.link}>{membership.active ? 'Continue in App' : 'Continue with Free Features'}</Text></TouchableOpacity>
    </ScrollView>
  </View>;
}
const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#fff' }, header: { flexDirection: 'row', alignItems: 'center', gap: 20, backgroundColor: Colors.primary, padding: 18 },
  back: { color: '#fff', fontSize: 16 }, headerTitle: { color: '#fff', fontSize: 19, fontWeight: '700' }, content: { padding: 20, gap: 14 },
  title: { fontSize: 23, fontWeight: '700', color: Colors.textDark }, body: { color: '#454545', lineHeight: 21, fontSize: 14 }, current: { fontWeight: '600', color: Colors.primary },
  plan: { padding: 16, gap: 8, borderWidth: 1, borderColor: '#ddd', borderRadius: 12 }, selected: { borderColor: Colors.primary, borderWidth: 2 },
  planTitle: { fontSize: 18, fontWeight: '700', color: Colors.textDark }, price: { fontSize: 21, color: Colors.primary, fontWeight: '700' },
  primary: { backgroundColor: Colors.primary, padding: 16, borderRadius: 9, alignItems: 'center' }, primaryText: { color: '#fff', fontWeight: '700', fontSize: 17 },
  secondary: { paddingVertical: 10, alignItems: 'center' }, link: { color: Colors.primary, fontSize: 14, textDecorationLine: 'underline' }, notice: { padding: 12, backgroundColor: '#FFF6DE', color: '#594500', lineHeight: 21 },
  legal: { flexDirection: 'row', gap: 24 }, space: { marginVertical: 14 },
});
