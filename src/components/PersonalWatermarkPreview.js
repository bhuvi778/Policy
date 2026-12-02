import React, { useEffect, useRef } from 'react';
import { Animated, Easing, Text, View } from 'react-native';
import { normalizePersonalWatermark } from '../utils/personalWatermark';

export default function PersonalWatermarkPreview({ value, width, height, video, visible = true }) {
  const settings = normalizePersonalWatermark(value);
  const scroll = useRef(new Animated.Value(0)).current;
  const rawTextWidth = settings.text.length * width * settings.size * 0.6;
  const textWidth = Math.min(width * 0.85, rawTextWidth);
  const fontSize = Math.max(1, width * settings.size * Math.min(1, width * 0.85 / Math.max(rawTextWidth, 1)));
  const moving = video && settings.mode === 'ticker';
  const period = Math.max(1, textWidth + width * 0.25);
  useEffect(() => {
    if (!moving || !visible || !settings.enabled || !width) return undefined;
    scroll.setValue(0);
    const animation = Animated.loop(Animated.timing(scroll, { toValue: -period, duration: Math.max(1, period / width * 7000), easing: Easing.linear, useNativeDriver: true }));
    animation.start(); return () => animation.stop();
  }, [moving, visible, width, period, settings.enabled, scroll]);
  if (!settings.enabled || !settings.text || !width || !height) return null;
  const y = height * settings.y;
  return <View pointerEvents="none" style={{ position: 'absolute', left: 0, top: 0, width, height: height * 0.8, overflow: 'hidden' }}>
    {moving ? <Animated.View style={{ position: 'absolute', top: Math.min(y - fontSize / 2, height * 0.8 - fontSize * 1.4), flexDirection: 'row', opacity: settings.opacity, transform: [{ translateX: scroll }] }}>{Array.from({ length: Math.ceil(width / period) + 2 }, (_, index) => <Text key={index} numberOfLines={1} style={{ width: period, paddingRight: width * 0.25, color: settings.color, fontSize, fontWeight: 'bold' }}>{settings.text}</Text>)}</Animated.View>
      : <View style={{ position: 'absolute', top: y - fontSize, left: Math.max(0, Math.min(width - textWidth, width * settings.x - textWidth / 2)), width: textWidth || width * 0.85, transform: [{ rotate: settings.orientation === 'diagonal' ? '-25deg' : '0deg' }] }}><Text numberOfLines={1} adjustsFontSizeToFit style={{ color: settings.color, opacity: settings.opacity, fontSize, textAlign: 'center', fontWeight: 'bold' }}>{settings.text}</Text></View>}
  </View>;
}
