import React, { useState } from 'react';
import { ActivityIndicator, Modal, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import MaterialIcons from 'react-native-vector-icons/MaterialIcons';
import { Colors } from '../theme/colors';
import { CONTENT_FORMATS, normalizeFilterText } from '../utils/contentFilters';

export default function ContentFilters({ filters, onChange, onReset, tags = [], count = 0, loading = false, error = '', onRetry, showSearch = true, openInitially = false }) {
  const [open, setOpen] = useState(openInitially);
  const update = values => onChange(current => ({ ...current, ...values }));
  const active = [filters.query, filters.format !== 'all', filters.language !== 'all', filters.tag].filter(Boolean).length;
  const chip = (label, selected, onPress, key = label) => <TouchableOpacity key={key} style={[styles.chip, selected && styles.selected]} accessibilityRole="button" accessibilityState={{ selected }} onPress={onPress}><Text style={[styles.chipText, selected && styles.selectedText]}>{label}</Text></TouchableOpacity>;
  return <View style={styles.root}>
    <View style={styles.searchRow}>
      {showSearch ? <View style={styles.search}><MaterialIcons name="search" size={20} color={Colors.textGray} /><TextInput accessibilityLabel="Search content in this section" placeholder="Search this section..." placeholderTextColor={Colors.textLight} value={filters.query} onChangeText={query => update({ query })} style={styles.input} />{filters.query ? <TouchableOpacity accessibilityLabel="Clear content search" onPress={() => update({ query: '' })}><MaterialIcons name="close" size={19} color={Colors.textGray} /></TouchableOpacity> : null}</View> : <Text style={styles.count}>{count} results</Text>}
      <TouchableOpacity style={styles.filterButton} accessibilityLabel="Open content filters" onPress={() => setOpen(true)}><MaterialIcons name="tune" size={20} color={Colors.primary} /><Text style={styles.filterText}>Filters{active ? ` (${active})` : ''}</Text></TouchableOpacity>
    </View>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} keyboardShouldPersistTaps="handled">{CONTENT_FORMATS.map(format => chip(format.label, filters.format === format.id, () => update({ format: format.id }), format.id))}</ScrollView>
    <View style={styles.meta}><Text style={styles.count}>{count} results{filters.language !== 'all' ? ` · ${filters.language === 'hindi' ? 'Hindi' : 'English'}` : ''}{filters.tag ? ` · ${filters.tag}` : ''}</Text>{loading ? <ActivityIndicator size="small" color={Colors.primary} /> : null}{active ? <TouchableOpacity accessibilityLabel="Clear all content filters" onPress={onReset}><Text style={styles.filterText}>Clear all</Text></TouchableOpacity> : null}</View>
    {error ? <TouchableOpacity onPress={onRetry}><Text style={styles.error}>{error} Tap to retry.</Text></TouchableOpacity> : null}
    <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
      <View style={styles.overlay}><View style={styles.sheet}>
        <View style={styles.titleRow}><Text style={styles.title}>Filter content</Text><TouchableOpacity accessibilityLabel="Close content filters" onPress={() => setOpen(false)}><MaterialIcons name="close" size={26} color={Colors.textGray} /></TouchableOpacity></View>
        <ScrollView keyboardShouldPersistTaps="handled" style={styles.body}>
          <Text style={styles.heading}>Format</Text><View style={styles.wrap}>{CONTENT_FORMATS.map(format => chip(format.label, filters.format === format.id, () => update({ format: format.id }), format.id))}</View>
          <Text style={styles.heading}>Language</Text><View style={styles.wrap}>{[['all', 'All languages'], ['english', 'English'], ['hindi', 'Hindi']].map(([id, label]) => chip(label, filters.language === id, () => update({ language: id }), id))}</View>
          {tags.length ? <><Text style={styles.heading}>Tags</Text><View style={styles.wrap}>{chip('All tags', !filters.tag, () => update({ tag: '' }), 'all')}{tags.map(tag => chip(tag, normalizeFilterText(filters.tag) === normalizeFilterText(tag), () => update({ tag }), tag))}</View></> : null}
        </ScrollView>
        <View style={styles.actions}><TouchableOpacity onPress={onReset} style={styles.reset}><Text style={styles.filterText}>Reset</Text></TouchableOpacity><TouchableOpacity style={styles.done} onPress={() => setOpen(false)}><Text style={styles.doneText}>Show results</Text></TouchableOpacity></View>
      </View></View>
    </Modal>
  </View>;
}

const styles = StyleSheet.create({
  root: { backgroundColor: '#fff', paddingHorizontal: 14, paddingVertical: 10 },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  search: { flex: 1, minHeight: 42, backgroundColor: '#F5F6F8', borderRadius: 10, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10 },
  input: { flex: 1, minWidth: 0, paddingVertical: 9, color: Colors.textDark, fontSize: 14 },
  filterButton: { flexDirection: 'row', alignItems: 'center', gap: 5, padding: 10 },
  filterText: { color: Colors.primary, fontWeight: '800', fontSize: 12 },
  chips: { gap: 7, paddingVertical: 10 }, chip: { paddingHorizontal: 12, paddingVertical: 9, borderRadius: 18, backgroundColor: '#F1F2F4' },
  selected: { backgroundColor: Colors.primary }, chipText: { color: Colors.textDark, fontSize: 12, fontWeight: '700' }, selectedText: { color: '#fff' },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 8 }, count: { flex: 1, color: Colors.textGray, fontSize: 12 }, error: { color: '#A44636', fontSize: 12, marginTop: 8 },
  overlay: { flex: 1, justifyContent: 'center', padding: 20, backgroundColor: 'rgba(0,0,0,0.45)' },
  sheet: { backgroundColor: '#fff', borderRadius: 16, padding: 18, maxHeight: '85%' }, titleRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  title: { fontSize: 20, fontWeight: '800', color: Colors.textDark }, body: { flexShrink: 1 }, heading: { fontSize: 14, fontWeight: '800', color: Colors.textDark, marginVertical: 12 }, wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 18 }, reset: { padding: 12 }, done: { flex: 1, padding: 13, backgroundColor: Colors.primary, borderRadius: 10, alignItems: 'center' }, doneText: { color: '#fff', fontWeight: '800' },
});
