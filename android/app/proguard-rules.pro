# Add project specific ProGuard rules here.
# By default, the flags in this file are appended to flags specified
# in /usr/local/Cellar/android-sdk/24.3.3/tools/proguard/proguard-android.txt
# You can edit the include path and order by changing the proguardFiles
# directive in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# react-native-reanimated
-keep class com.swmansion.reanimated.** { *; }
-keep class com.facebook.react.turbomodule.** { *; }

# Add any project specific keep options here:

# Razorpay calls the payment listeners from its native checkout activity.
-keepattributes *Annotation*
-dontwarn com.razorpay.**
-keep class com.razorpay.** { *; }
-keepclasseswithmembers class * {
    public void onPayment*(...);
}

# R8 can merge Media3's API-31-only media metrics references into classes loaded
# on Android 9-11, causing LogSessionId NoClassDefFoundError during reel export.
# Keep the transformer boundaries intact; other libraries remain optimized.
# https://github.com/androidx/media/issues/2535
-keep,allowobfuscation class androidx.media3.transformer.** { *; }
