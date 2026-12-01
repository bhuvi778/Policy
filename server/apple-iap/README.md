# PolicyBhandar Apple billing adapter

Deployment is not automatic. See the complete
[integration and release instructions](../../docs/ios-apple-billing-release.md).
Copy this package into the backend, add the User schema field before compiling
the model, mount the router with existing auth/models, and configure actual Apple
products, notifications and test accounts before enabling checkout.

`catalog.example.json` is deliberately disabled and has no invented product IDs.
This package must never be made available using a client's supplied catalog,
account UUID or decoded transaction claims. Only the HTTP router validates
Apple's signed payload and invokes the internal durable transaction processor.

Run `npm ci` and `npm test` here for isolated MongoDB integration tests. Production
uses `npm ci --omit=dev`. Tests do not use your live database or payment account.
