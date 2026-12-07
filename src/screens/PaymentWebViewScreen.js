import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, AppState, Linking, Platform, StatusBar, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { WebView } from 'react-native-webview';
import MaterialIcons from 'react-native-vector-icons/MaterialIcons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Colors } from '../theme/colors';
import { useAuth } from '../context/AuthContext';
import { getSubscriptionInfo } from '../services/appData';
import { reconcilePayment, verifyPaymentOrder, verifyPaymentSubscription } from '../services/api';
import { buildPaymentVerification, buildRazorpayOptions, isHttpsPaymentUrl, isStoreUrl, membershipMatchesCheckout, paymentReturnState, reconciliationConfirmsCheckout, recoverReceiptFromSdkError, waitForMembership } from '../services/paymentCheckout';
import { savePendingPayment, clearPendingPayment } from '../services/paymentRecovery';

const PaymentWebViewScreen = ({ navigation, route }) => {
  const insets = useSafeAreaInsets();
  const { refreshProfile, token, user, handleUnauthorized } = useAuth();
  const webRef = useRef(null);
  const alive = useRef(true);
  const session = useRef(token);
  const currentToken = useRef(token);
  currentToken.current = token;
  const busy = useRef(false);
  const sdkBusy = useRef(false);
  const queued = useRef(false);
  const syncRef = useRef(null);
  const pollTimer = useRef(null);
  const sdkTimer = useRef(null);
  const pollCount = useRef(0);
  const started = useRef(false);
  const finished = useRef(false);
  const receipt = useRef(route?.params?.pendingPayment?.receipt || null);
  const verified = useRef(!!route?.params?.pendingPayment?.verified);
  const verificationAttempted = useRef(!!route?.params?.pendingPayment?.receipt);
  const externalPayment = useRef(false);
  const [loading, setLoading] = useState(true);
  const [phase, setPhase] = useState('opening');
  const [message, setMessage] = useState('Opening secure Razorpay checkout...');
  const checkout = route?.params?.checkout || null;
  const expectedMembership = checkout || route?.params?.expectedMembership || null;
  const url = route?.params?.url || '';
  const title = route?.params?.title || 'Payment';
  const fromRegistration = !!route?.params?.fromRegistration;
  const isCurrent = useCallback(() => alive.current && session.current === currentToken.current, []);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; clearTimeout(pollTimer.current); clearTimeout(sdkTimer.current); };
  }, []);

  const returnToApp = useCallback((active) => {
    if (!isCurrent()) return;
    navigation.reset({ index: 0, routes: [{ name: fromRegistration ? (active ? 'Onboarding' : 'Subscription') : 'Home' }] });
  }, [fromRegistration, isCurrent, navigation]);

  const checkMembership = useCallback(async () => {
    const confirmsAccess = profile => !!expectedMembership?.planId && getSubscriptionInfo(profile).active && membershipMatchesCheckout(profile, expectedMembership, !verified.current);
    const fresh = await waitForMembership(refreshProfile, confirmsAccess, { isCurrent });
    if (!isCurrent()) return;
    const active = !!fresh && confirmsAccess(fresh);
    setLoading(false);
    if (active) {
      finished.current = true;
      if (checkout) await clearPendingPayment(user, checkout).catch(() => {});
      if (!isCurrent()) return false;
      setPhase('active');
      setMessage('Your membership is active.');
      // Navigate as soon as the authenticated server profile confirms access.
      // Dismissing the confirmation must not be required to leave checkout.
      returnToApp(true);
      Alert.alert(verified.current ? (checkout?.mode === 'trial' ? 'Trial / Autopay confirmed' : 'Payment successful') : 'Membership active', 'Your plan is active. You can continue in the app.', [
        { text: 'OK' },
      ]);
    } else {
      setPhase('pending');
      setMessage(verified.current
        ? 'Payment verified. Waiting for the server to activate your plan. Do not pay again; check status shortly.'
        : 'The server has not confirmed an active plan yet. If money was deducted, do not pay again; check status or contact support.');
    }
    return active;
  }, [checkout, expectedMembership, isCurrent, refreshProfile, returnToApp, user]);

  const refreshStatus = useCallback(async (resetPolling = false) => {
    if (finished.current || !isCurrent()) return;
    if (resetPolling) pollCount.current = 0;
    if (busy.current) { queued.current = true; return; }
    clearTimeout(pollTimer.current);
    busy.current = true;
    setLoading(true); setPhase('verifying');
    setMessage('Checking your payment securely. Please do not pay again...');
    try {
      // A lost verification response may already have committed. Avoid replaying
      // a legacy verify endpoint if a new matching entitlement is already present.
      if (receipt.current && !verified.current && verificationAttempted.current && await checkMembership()) return;
      if (!verified.current && receipt.current) {
        try {
          verificationAttempted.current = true;
          const body = buildPaymentVerification(checkout, receipt.current);
          const result = checkout.mode === 'trial' ? await verifyPaymentSubscription(body) : await verifyPaymentOrder(body);
          if (!isCurrent()) return;
          if (result?.data?.success !== true) throw new Error('Payment verification has not been acknowledged.');
          verified.current = true;
          await savePendingPayment(user, checkout, receipt.current, true).catch(() => {});
        } catch (error) { if (isCurrent() && await handleUnauthorized?.(error)) return; }
      }
      if (!verified.current && checkout) {
        try {
          const result = await reconcilePayment(checkout);
          if (!isCurrent()) return;
          if (reconciliationConfirmsCheckout(result, checkout)) {
            verified.current = true;
            await savePendingPayment(user, checkout, receipt.current, true).catch(() => {});
          }
        } catch (error) { if (isCurrent() && await handleUnauthorized?.(error)) return; }
      }
      if (isCurrent()) await checkMembership();
    } catch (_) {
      if (isCurrent()) { setPhase('pending'); setMessage('Payment confirmation is pending. Do not pay again if money was deducted. Check status shortly.'); }
    } finally {
      busy.current = false;
      if (isCurrent() && !finished.current) {
        setLoading(false);
        const delays = [2000, 4000, 8000, 15000];
        if (queued.current || pollCount.current < delays.length) {
          const delay = queued.current ? 0 : delays[pollCount.current++]; queued.current = false;
          pollTimer.current = setTimeout(() => syncRef.current?.(), delay);
        }
      }
    }
  }, [checkMembership, checkout, handleUnauthorized, isCurrent, user]);
  syncRef.current = refreshStatus;

  const verifyReceipt = useCallback(async response => {
    if (!checkout || finished.current || !isCurrent()) return;
    receipt.current = response;
    await savePendingPayment(user, checkout, response).catch(() => {});
    if (isCurrent()) await refreshStatus();
  }, [checkout, isCurrent, refreshStatus, user]);

  const openNativeCheckout = useCallback(async () => {
    if (sdkBusy.current || busy.current || finished.current || !checkout || !isCurrent() || receipt.current) return;
    setPhase('opening');
    setLoading(true);
    setMessage('Opening secure Razorpay checkout...');
    sdkBusy.current = true;
    let persisted = false;
    try {
      await savePendingPayment(user, checkout);
      persisted = true;
      if (!isCurrent()) return;
      // Load the official SDK only for an order/subscription created by our backend.
      const RazorpayCheckout = require('react-native-razorpay').default;
      // A missing native callback must not leave the screen permanently busy.
      sdkTimer.current = setTimeout(() => { if (isCurrent() && !finished.current) syncRef.current?.(); }, 45000);
      const response = await RazorpayCheckout.open(buildRazorpayOptions(checkout));
      sdkBusy.current = false;
      clearTimeout(sdkTimer.current);
      if (isCurrent()) await verifyReceipt(response);
    } catch (error) {
      sdkBusy.current = false; clearTimeout(sdkTimer.current);
      if (!isCurrent() || finished.current) return;
      if (!persisted) {
        setLoading(false); setPhase('blocked');
        setMessage('Checkout could not start because its recovery details could not be saved. Free device storage and try again. No new payment was started.');
        return;
      }
      // Cancellation/error from the UI is not evidence of a failed bank debit.
      // Keep the same reference and ask the authenticated server before retrying.
      const recovered = recoverReceiptFromSdkError(checkout, error);
      if (recovered) await verifyReceipt(recovered);
      else await refreshStatus();
    } finally {
      sdkBusy.current = false;
    }
  }, [checkout, isCurrent, refreshStatus, user, verifyReceipt]);

  useEffect(() => {
    if (!checkout || started.current) return;
    started.current = true;
    if (route?.params?.pendingPayment) refreshStatus();
    else openNativeCheckout();
  }, [checkout, openNativeCheckout, refreshStatus]);

  useEffect(() => {
    const listener = AppState.addEventListener('change', state => {
      if (state === 'active' && (checkout || externalPayment.current)) {
        externalPayment.current = false;
        refreshStatus();
      }
    });
    return () => listener.remove();
  }, [checkout, refreshStatus]);

  const handleRequest = useCallback((request) => {
    const next = request?.url || '';
    if (!next || next === 'about:blank') return true;
    if (isStoreUrl(next)) {
      Alert.alert('Use Razorpay checkout', 'A store redirect was blocked. Return to checkout and choose an available payment method.');
      return false;
    }
    if (next.startsWith('policybhandar://payment')) { refreshStatus(); return false; }
    if (/^https?:\/\//i.test(next)) return true;
    // Never forward an Android intent or its browser_fallback_url to the store.
    let target = next;
    if (next.startsWith('intent://')) {
      const scheme = next.match(/;scheme=([a-z0-9.-]+);/i)?.[1];
      target = scheme ? `${scheme}://${next.slice(9).split('#Intent;')[0]}` : '';
    }
    if (!/^(upi|phonepe|tez|gpay|paytmmp):\/\//i.test(target)) {
      Alert.alert('Payment method unavailable', 'Please return to checkout and choose another payment method.');
      return false;
    }
    Linking.canOpenURL(target).then(async supported => {
      if (!isCurrent()) return;
      if (!supported) throw new Error('The selected payment app is not installed. Choose another method in Razorpay.');
      externalPayment.current = true;
      await Linking.openURL(target);
    }).catch(error => { if (isCurrent()) Alert.alert('Payment app unavailable', error?.message || 'Choose another payment method.'); });
    return false;
  }, [isCurrent, refreshStatus]);

  const handleNavChange = useCallback(state => {
    const result = paymentReturnState(state?.url);
    if (result === 'returned') refreshStatus();
    if (result === 'failed') {
      setLoading(false);
      setMessage('Payment did not complete. Check status if money was deducted.');
    }
  }, [refreshStatus]);

  const closePayment = () => {
    if (finished.current) return returnToApp(true);
    Alert.alert('Close payment?', 'If money was deducted, check status before paying again.', [
      { text: 'Stay', style: 'cancel' },
      { text: 'Close', onPress: () => returnToApp(false) },
    ]);
  };

  const hosted = !checkout && isHttpsPaymentUrl(url);
  return (
    <View style={styles.root}>
      <StatusBar backgroundColor={Colors.primary} barStyle="light-content" />
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <TouchableOpacity style={styles.iconBtn} onPress={closePayment}><MaterialIcons name="close" size={24} color="#fff" /></TouchableOpacity>
        <Text style={styles.headerTitle} numberOfLines={1}>{title}</Text>
        <TouchableOpacity style={styles.iconBtn} onPress={() => refreshStatus(true)}><MaterialIcons name="refresh" size={22} color="#fff" /></TouchableOpacity>
      </View>
      {hosted ? <WebView
        ref={webRef} source={{ uri: url }} style={styles.webview} originWhitelist={['*']}
        onShouldStartLoadWithRequest={handleRequest}
        onOpenWindow={event => {
          const next = event.nativeEvent?.targetUrl;
          if (next && handleRequest({ url: next }) && /^https?:\/\//i.test(next)) webRef.current?.injectJavaScript(`window.location.href=${JSON.stringify(next)};true;`);
        }}
        onNavigationStateChange={handleNavChange} javaScriptEnabled domStorageEnabled
        onLoadEnd={() => setLoading(false)}
        onError={() => { setLoading(false); setMessage('Payment page could not load. Check status if money was deducted.'); }}
      /> : null}
      {checkout || !hosted ? <View style={styles.emptyRoot}>
        {loading ? <ActivityIndicator color={Colors.primary} /> : null}
        <Text style={styles.emptyTitle}>{checkout ? message : 'Secure payment link unavailable. Return to plans and retry.'}</Text>
        <TouchableOpacity style={styles.emptyBtn} disabled={loading} onPress={() => refreshStatus(true)}><Text style={styles.emptyBtnText}>Check payment status</Text></TouchableOpacity>
        {checkout && ['pending', 'blocked'].includes(phase) && !receipt.current && !sdkBusy.current ? <TouchableOpacity style={styles.emptyBtn} disabled={loading} onPress={openNativeCheckout}><Text style={styles.emptyBtnText}>Resume this checkout</Text></TouchableOpacity> : null}
      </View> : <View style={styles.loader}>
        {loading ? <ActivityIndicator color={Colors.primary} /> : null}
        <Text style={[styles.loaderText, { flex: 1 }]}>{message}</Text>
        <TouchableOpacity disabled={loading} onPress={refreshStatus}><Text style={styles.loaderText}>Check status</Text></TouchableOpacity>
      </View>}
    </View>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#fff' },
  header: {
    alignItems: 'center',
    backgroundColor: Colors.primary,
    elevation: 4,
    flexDirection: 'row',
    paddingBottom: 10,
    paddingHorizontal: 10,
  },
  iconBtn: {
    alignItems: 'center',
    height: 40,
    justifyContent: 'center',
    width: 40,
  },
  headerTitle: {
    color: '#fff',
    flex: 1,
    fontSize: 17,
    fontWeight: '800',
    textAlign: 'center',
  },
  loader: {
    alignItems: 'center',
    backgroundColor: '#fff',
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'center',
    minHeight: 42,
  },
  loaderText: {
    color: Colors.textGray,
    fontSize: 12,
    fontWeight: '700',
  },
  webview: {
    flex: 1,
  },
  emptyRoot: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
    padding: 24,
  },
  emptyTitle: {
    color: Colors.textDark,
    fontSize: 16,
    fontWeight: '800',
    textAlign: 'center',
  },
  emptyBtn: {
    backgroundColor: Colors.primary,
    borderRadius: 10,
    marginTop: 16,
    paddingHorizontal: 18,
    paddingVertical: 11,
  },
  emptyBtnText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '800',
  },
});

const PaymentRouteScreen = props => {
  if (Platform?.OS === 'ios') {
    const Screen = require('./AppleMembershipScreen').default;
    return <Screen {...props} />;
  }
  return <PaymentWebViewScreen {...props} />;
};
export default PaymentRouteScreen;
