import React from 'react';
import { StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { normalizePersonalWatermark } from '../utils/personalWatermark';

const COLORS = ['#111111', '#FFFFFF', '#C0392B', '#1A237E', '#1B5E20'];
export default function PersonalWatermarkControls({ value, onChange, video }) {
  const settings = normalizePersonalWatermark(value);
  const change = patch => onChange(normalizePersonalWatermark({ ...settings, ...patch }));
  const choice = (label, patch, active = false) => <TouchableOpacity key={label} accessibilityRole="button" accessibilityState={{ selected: active }} onPress={() => change(patch)} style={[styles.button, active && styles.active]}><Text style={styles.label}>{label}</Text></TouchableOpacity>;
  return <View style={styles.box}>
    <TouchableOpacity accessibilityRole="checkbox" accessibilityState={{ checked: settings.enabled }} onPress={() => change({ enabled: !settings.enabled })}><Text style={styles.heading}>{settings.enabled ? '☑' : '☐'} Add Watermark</Text></TouchableOpacity>
    {settings.enabled ? <>
      <TextInput accessibilityLabel="Watermark name and mobile" value={settings.text} onChangeText={text => change({ text })} maxLength={120} placeholder="Your name and mobile" style={styles.input} />
      {video ? <View style={styles.row}>{choice('Static', { mode: 'static' }, settings.mode === 'static')}{choice('Scrolling ticker', { mode: 'ticker', orientation: 'horizontal' }, settings.mode === 'ticker')}</View> : null}
      <Text style={styles.label}>Position</Text>
      <View style={styles.row}>{choice('Top', { y: 0.15 })}{choice('Centre', { x: 0.5, y: 0.5 })}{choice('Lower', { y: 0.75 })}</View>
      <View style={styles.row}>{choice('←', { x: settings.x - 0.05 })}{choice('→', { x: settings.x + 0.05 })}{choice('↑', { y: settings.y - 0.05 })}{choice('↓', { y: settings.y + 0.05 })}</View>
      <Text style={styles.label}>Size</Text><View style={styles.row}>{choice('Small', { size: 0.035 })}{choice('Medium', { size: 0.055 })}{choice('Large', { size: 0.08 })}</View>
      <Text style={styles.label}>Opacity {Math.round(settings.opacity * 100)}%</Text><View style={styles.row}>{choice('Less visible', { opacity: settings.opacity - 0.05 })}{choice('More visible', { opacity: settings.opacity + 0.05 })}</View>
      <Text style={styles.label}>Color</Text><View style={styles.row}>{COLORS.map(color => <TouchableOpacity key={color} accessibilityLabel={`Watermark color ${color}`} onPress={() => change({ color })} style={[styles.swatch, { backgroundColor: color }, color === settings.color && styles.selected]} />)}</View>
      {settings.mode === 'static' ? <View style={styles.row}>{choice('Diagonal', { orientation: 'diagonal' }, settings.orientation === 'diagonal')}{choice('Horizontal', { orientation: 'horizontal' }, settings.orientation === 'horizontal')}</View> : null}
      <Text style={styles.hint}>Keep the watermark clear of policy disclaimers. Check the generated preview before saving.</Text>
    </> : null}
  </View>;
}
const styles = StyleSheet.create({
  box: { borderWidth: 1, borderColor: '#ddd', padding: 12, borderRadius: 10, marginVertical: 12, gap: 8 }, heading: { fontSize: 16, fontWeight: '700', color: '#222' },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 }, button: { paddingVertical: 8, paddingHorizontal: 12, backgroundColor: '#f4f4f4', borderRadius: 7, borderWidth: 1, borderColor: '#ddd' }, active: { borderColor: '#C7332D', backgroundColor: '#fff0ee' },
  label: { color: '#333', fontSize: 13 }, input: { borderWidth: 1, borderColor: '#ddd', padding: 10, borderRadius: 7, color: '#111' }, hint: { color: '#555', fontSize: 12, lineHeight: 18 }, swatch: { width: 30, height: 30, borderWidth: 1, borderColor: '#999', borderRadius: 15 }, selected: { borderWidth: 3, borderColor: '#F39C12' },
});
