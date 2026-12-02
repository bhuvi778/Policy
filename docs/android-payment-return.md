# Android payment return — v52 / 1.0.51

The normal Buy Now flow opens the official Razorpay Android SDK. That SDK starts
its CheckoutActivity for a result and delivers payment data through its registered
ActivityEventListener/JavaScript promise. The app does not send this purchase to a
browser callback URL or a store URL. No extra Android intent filter is needed for
that native Activity result; adding a custom browser redirect is not a substitute
for the SDK's completion handler.

Previously a confirmed active membership left the customer on the payment screen
until they pressed Continue. After signature verification succeeds on the backend
and a fresh authenticated profile confirms the purchased plan, the app now resets
navigation automatically: existing members go to Home, registration goes to
Onboarding. The success alert is informational; dismissing it is not required to
perform the navigation.

A verified receipt awaiting activation is rechecked when the app resumes without
opening checkout or submitting the payment again. Cancellation, failed or pending
verification, and a different active plan do not produce a success navigation.
If the screen unmounts during receipt cleanup, it cannot show a stale confirmation
over another session. Pending receipts remain recoverable by the original app
account when verification must be retried.

Tests simulate the native SDK result, background/foreground transitions, backend
verification/profile responses, delayed activation, cancellation, failed
verification and unmount during cleanup. They are not real UPI/card payments.
There was no connected ADB device for the change, and no live charge was made.
Actual PhonePe/GPay/bank-app return behavior and Razorpay capture status still
need a real device plus a controlled payment test. A user closing the external
payment app or Android terminating the process before the SDK delivers a receipt
cannot be treated as a confirmed payment by this client. Backend reconciliation
is needed if the receipt is never delivered.

The legacy hosted-link fallback still depends on the merchant's configured HTTPS
return/callback and backend activation. A success URL is only a signal to fetch
membership status; it is never payment proof. This change does not deploy a
Razorpay webhook, payment-status endpoint, or modify the live backend.

Use the v52 AAB for these changes; the previously delivered v51 artifact does not
contain them. No Play Console upload or publication is performed by the build.

Reference: [Razorpay Android React Native integration](https://razorpay.com/docs/payments/payment-gateway/react-native-integration/standard/integration-steps-android/).
