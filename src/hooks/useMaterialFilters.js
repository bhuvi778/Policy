import { useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { getMaterials, getMaterialTags } from '../services/api';
import { getUserProfileRole, normalizeMaterialsForUser } from '../services/contentMapper';
import { EMPTY_CONTENT_FILTERS, contentTagOptions, hasContentFilters, inferMaterialScope, matchesContentFilters, materialFilterParams, uniqueContentItems } from '../utils/contentFilters';

export default function useMaterialFilters(source = [], { scopeKey = '', scope: providedScope = {}, profileRole = '', initialFormat = 'all', baseQuery = '', allowGlobal = false, inferScope = true, fetchInitially = true } = {}) {
  const auth = useAuth() || {};
  const user = auth.user || {};
  const token = auth.token;
  const userRef = useRef(user); userRef.current = user;
  const [filters, setFilters] = useState(() => ({ ...EMPTY_CONTENT_FILTERS, format: initialFormat }));
  const [remote, setRemote] = useState(null);
  const [tagData, setTagData] = useState(null);
  const [revision, setRevision] = useState(0);
  const retryKey = useRef(null);
  const session = useRef(null);
  const owner = String(user._id || user.id || user.mobile || '');
  const scope = inferScope ? inferMaterialScope(source, providedScope) : providedScope;
  const scopeId = `${scope.categoryId || ''}:${scope.subcategoryId || ''}`;
  const boundary = `${owner}:${profileRole || getUserProfileRole(user)}:${scopeKey}`;
  useEffect(() => { setFilters({ ...EMPTY_CONTENT_FILTERS, format: initialFormat }); }, [boundary, initialFormat]);
  const key = JSON.stringify([boundary, scopeId, filters, baseQuery]);
  const enabled = !!owner && !!(((scope.categoryId || scope.subcategoryId) && (fetchInitially || hasContentFilters(filters))) || (allowGlobal && hasContentFilters(filters)));
  const local = useMemo(() => source.filter(item => matchesContentFilters(item, filters)), [source, filters]);

  useEffect(() => {
    let current = true;
    if (owner && scope.categoryId) getMaterialTags(scope, { token: null, timeout: 8000 }).then(response => {
      const values = response?.data?.data || response?.data || [];
      if (current && Array.isArray(values)) setTagData({ boundary, scopeId, values });
    }).catch(() => {});
    return () => { current = false; };
  }, [boundary, scopeId]);

  useEffect(() => {
    const request = { key, current: true, busy: false, page: 0, pages: 1 };
    session.current = request;
    if (!enabled) return () => { request.current = false; };
    const fetchPage = async page => {
      if (!request.current || request.busy) return;
      request.busy = true;
      setRemote(previous => ({ key, items: previous?.key === key ? previous.items : local, loading: true, error: '' }));
      try {
        const response = await getMaterials({ ...materialFilterParams(filters, scope, baseQuery), page, limit: 60 }, { token: null, timeout: 12000, cache: retryKey.current !== key });
        if (response?.data?.success === false) throw Error('Content could not be refreshed.');
        // Preserve the explicit role selected through the existing scope picker.
        // This affects public catalogue browsing, not download or plan access.
        const catalogueUser = profileRole ? { ...userRef.current, designation: profileRole } : userRef.current;
        const items = await normalizeMaterialsForUser(response.data, 'Materials', catalogueUser);
        if (!request.current) return;
        if (retryKey.current === key) retryKey.current = null;
        const body = response.data;
        const pages = Number(body?.pages || body?.totalPages || body?.pagination?.pages || body?.data?.pages || (items.length >= 60 ? page + 1 : page));
        request.page = page; request.pages = pages;
        setRemote(previous => {
          const before = page > 1 && previous?.key === key ? previous.items : [];
          const merged = uniqueContentItems([...before, ...items]);
          if (page > 1 && merged.length === before.length) request.pages = page;
          return { key, items: merged, loading: false, error: '' };
        });
      } catch (_) {
        if (request.current) setRemote(previous => ({ key, items: previous?.key === key ? previous.items : local, loading: false, error: 'Could not refresh content. Saved matches are still available.' }));
      } finally { request.busy = false; }
    };
    request.fetchPage = fetchPage;
    const timer = setTimeout(() => fetchPage(1), filters.query ? 300 : 0);
    return () => { request.current = false; clearTimeout(timer); };
  }, [key, enabled, token, revision]);

  const current = enabled && remote?.key === key ? remote : null;
  const items = useMemo(() => {
    const candidates = current?.loading || current?.error ? uniqueContentItems([...(current.items || []), ...local]) : current?.items || local;
    return candidates.filter(item => matchesContentFilters(item, filters));
  }, [current?.items, current?.loading, current?.error, local, filters]);
  const tags = useMemo(() => contentTagOptions([...source, ...(current?.items || [])], tagData?.boundary === boundary && tagData?.scopeId === scopeId ? tagData.values : []), [source, current?.items, tagData, boundary, scopeId]);
  return {
    filters, setFilters, items, tags,
    active: hasContentFilters(filters), loading: enabled && (!current || current.loading), error: current?.error || '',
    hasMore: !!(enabled && session.current?.key === key && session.current?.page > 0 && session.current.page < session.current.pages),
    reset: () => setFilters({ ...EMPTY_CONTENT_FILTERS }), retry: () => { retryKey.current = key; setRevision(value => value + 1); },
    loadMore: () => { const request = session.current; if (request?.key === key && request.current && !request.busy && request.page > 0 && request.page < request.pages) request.fetchPage?.(request.page + 1); },
  };
}
