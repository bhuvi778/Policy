export const BASE_URL = 'https://api2.primeimpact.in';

let currentToken = null;
let authSessionVersion = 0;
export const getAuthSessionVersion = () => authSessionVersion;
const PUBLIC_GET_CACHE_TTL_MS = 2 * 60 * 1000;
const publicGetCache = new Map();
const publicGetInflight = new Map();
const publicGetFailures = new Map();
const PUBLIC_GET_FAILURE_COOLDOWN_MS = 15000;

export class ApiError extends Error {
  constructor(message, response, data) {
    super(message);
    this.name = 'ApiError';
    this.response = response;
    this.data = data;
  }
}

export const setAuthToken = (token) => {
  if (currentToken !== (token || null)) authSessionVersion += 1;
  currentToken = token || null;
};

const buildUrl = (path, params = {}) => {
  const url = new URL(path.startsWith('http') ? path : `${BASE_URL}${path}`);
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') {
      url.searchParams.set(key, String(value));
    }
  });
  return url.toString();
};

const isFormData = (body) =>
  typeof FormData !== 'undefined' && body instanceof FormData;

const toJson = async (response) => {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch (_) {
    return text;
  }
};

export const apiRequest = async (path, options = {}) => {
  const {
    method = 'GET',
    params,
    body,
    headers = {},
    token = currentToken,
    timeout = 15000,
    cache = true,
  } = options;

  const hasFormBody = isFormData(body);
  const url = buildUrl(path, params);
  const methodName = String(method || 'GET').toUpperCase();
  const canUsePublicGetCache = cache !== false && methodName === 'GET' && !body && token === null;
  const cacheKey = canUsePublicGetCache ? url : '';

  if (canUsePublicGetCache) {
    const cached = publicGetCache.get(cacheKey);
    if (cached && Date.now() - cached.savedAt <= PUBLIC_GET_CACHE_TTL_MS) {
      return { data: cached.data, status: cached.status, headers: cached.headers };
    }
    const inflight = publicGetInflight.get(cacheKey);
    if (inflight) return inflight;
    const failed = publicGetFailures.get(cacheKey);
    if (failed && Date.now() - failed.savedAt < PUBLIC_GET_FAILURE_COOLDOWN_MS) throw failed.error;
  }

  const runRequest = async () => {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeout);

    try {
      const response = await fetch(url, {
        method,
        headers: {
          Accept: 'application/json',
          ...(body && !hasFormBody ? { 'Content-Type': 'application/json' } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...headers,
        },
        body: body ? (hasFormBody ? body : JSON.stringify(body)) : undefined,
        signal: controller.signal,
      });

      const data = await toJson(response);
      if (!response.ok || data?.success === false) {
        const message =
          data?.message ||
          data?.error ||
          `Request failed with status ${response.status}`;
        throw new ApiError(message, response, data);
      }

      const result = { data, status: response.status, headers: response.headers };
      if (canUsePublicGetCache) {
        publicGetFailures.delete(cacheKey);
        publicGetCache.set(cacheKey, { ...result, savedAt: Date.now() });
      }
      return result;
    } catch (error) {
      const failure = error.name === 'AbortError'
        ? new ApiError('Request timed out. Please try again.', null, null) : error;
      if (error.name === 'AbortError') failure.code = 'REQUEST_TIMEOUT';
      if (canUsePublicGetCache && (!failure.response || failure.response.status >= 500)) {
        publicGetFailures.set(cacheKey, { error: failure, savedAt: Date.now() });
      }
      throw failure;
    } finally {
      clearTimeout(timeoutId);
      if (canUsePublicGetCache) publicGetInflight.delete(cacheKey);
    }
  };

  const requestPromise = runRequest();
  if (canUsePublicGetCache) {
    publicGetInflight.set(cacheKey, requestPromise);
  }
  return requestPromise;
};

const isMissingEndpointError = (error) => {
  const status = error?.response?.status;
  const message = String(
    error?.data?.error ||
    error?.data?.message ||
    (typeof error?.data === 'string' ? error.data : '') ||
    error?.message ||
    ''
  ).toLowerCase();
  const hasStructuredApiError =
    error?.data &&
    typeof error.data === 'object' &&
    !Array.isArray(error.data);

  return (
    message.includes('cannot post') ||
    message.includes('cannot put') ||
    message.includes('cannot get') ||
    message.includes('route not found') ||
    message.includes('endpoint not found') ||
    (!hasStructuredApiError && status === 404 && message.includes('not found'))
  );
};

const formDataFrom = (payload = {}, includeEmpty = false) => {
  const formData = new FormData();
  Object.entries(payload).forEach(([key, value]) => {
    if (value !== undefined && value !== null && (includeEmpty || value !== '')) {
      formData.append(key, value);
    }
  });
  return formData;
};

const compactPayload = (payload = {}) =>
  Object.fromEntries(
    Object.entries(payload).filter(([, value]) =>
      value !== undefined && value !== null && value !== ''
    ),
  );

const PROFILE_IMAGE_FIELDS = [
  'profileImage',
  'profilePhoto',
  'photo',
  'avatar',
  'image',
  'file',
];

const isUploadFile = (value) =>
  value &&
  typeof value === 'object' &&
  typeof value.uri === 'string' &&
  value.uri.trim();

const getProfileImageFile = (payload = {}) => {
  for (const field of PROFILE_IMAGE_FIELDS) {
    if (isUploadFile(payload[field])) return payload[field];
  }
  return null;
};

const withoutProfileImageFields = (payload = {}) =>
  Object.fromEntries(
    Object.entries(payload).filter(([key]) => !PROFILE_IMAGE_FIELDS.includes(key)),
  );

const isUnexpectedUploadFieldError = (error) => {
  const message = String(
    error?.data?.error ||
    error?.data?.message ||
    error?.message ||
    ''
  ).toLowerCase();
  return message.includes('unexpected field') || message.includes('unexpected file field');
};

export const sendOTP = (mobile, email, name = '', password = '') =>
  apiRequest('/api/auth/register-init', {
    method: 'POST',
    body: { mobile, email, name, password },
  });

export const checkMobileRegistration = async (mobile) => {
  try {
    const res = await apiRequest('/api/auth/register-init', {
      method: 'POST',
      body: { mobile },
      timeout: 10000,
    });

    const payload = res.data || {};
    const exists =
      payload.exists ??
      payload.registered ??
      payload.isRegistered ??
      payload.userExists ??
      payload?.user?.exists;

    if (typeof exists === 'boolean') {
      return { exists };
    }

    return { exists: false };
  } catch (error) {
    const message = String(
      error?.data?.error ||
      error?.data?.message ||
      error?.message ||
      ''
    ).toLowerCase();

    if (
      message.includes('already registered') ||
      message.includes('already exist') ||
      message.includes('duplicate')
    ) {
      return { exists: true };
    }

    if (
      message.includes('email: please add an email') ||
      message.includes('email: please add a valid email') ||
      message.includes('please add an email') ||
      message.includes('please add a valid email')
    ) {
      return { exists: false };
    }

    if (message.includes('password') && !message.includes('email')) {
      return { exists: true };
    }

    throw error;
  }
};

export const loginUser = (identifier, password) => {
  const normalizedIdentifier = String(identifier || '').trim();
  const digits = normalizedIdentifier.replace(/\D/g, '');
  const isEmail = normalizedIdentifier.includes('@');
  const mobile = !isEmail && digits.length >= 10 ? digits.slice(-10) : '';
  const email = isEmail ? normalizedIdentifier : '';

  return apiRequest('/api/auth/login', {
    method: 'POST',
    body: {
      identifier: normalizedIdentifier,
      ...(mobile ? { mobile } : {}),
      ...(email ? { email } : {}),
      password,
    },
  });
};

export const setRegistrationPassword = async ({
  mobile = '',
  email = '',
  currentPassword = '',
  newPassword = '',
} = {}) => {
  const nextPass = String(newPassword || '').trim();
  const oldPass = String(currentPassword || '').trim();
  if (!nextPass || !oldPass || nextPass === oldPass) return null;

  const endpoints = [
    '/api/auth/change-password',
    '/api/auth/password',
    '/api/auth/set-password',
    '/api/auth/update-password',
    '/api/user/change-password',
    '/api/users/change-password',
  ];

  const baseIdentity = {
    ...(mobile ? { mobile } : {}),
    ...(email ? { email } : {}),
  };
  const payloads = [
    {
      ...baseIdentity,
      currentPassword: oldPass,
      oldPassword: oldPass,
      password: oldPass,
      newPassword: nextPass,
      confirmPassword: nextPass,
      password_confirmation: nextPass,
    },
    {
      ...baseIdentity,
      currentPassword: oldPass,
      newPassword: nextPass,
      confirmPassword: nextPass,
    },
    {
      ...baseIdentity,
      oldPassword: oldPass,
      newPassword: nextPass,
      confirmPassword: nextPass,
    },
    {
      ...baseIdentity,
      password: oldPass,
      newPassword: nextPass,
      password_confirmation: nextPass,
    },
  ];

  let lastError = null;
  for (const path of endpoints) {
    for (const body of payloads) {
      for (const method of ['POST', 'PUT']) {
        try {
          return await apiRequest(path, {
            method,
            body,
            timeout: 10000,
          });
        } catch (error) {
          lastError = error;
          const status = error?.response?.status;
          if (status === 401 || status === 403) throw error;
          if (isMissingEndpointError(error)) continue;
        }
      }
    }
  }

  if (lastError && isMissingEndpointError(lastError)) {
    throw new ApiError(
      'Password update is not available on the backend. Please start signup again so your password is saved before OTP.',
      null,
      null,
    );
  }

  throw lastError || new ApiError('Unable to set registration password.', null, null);
};

export const verifyOTP = (userId, otp) =>
  apiRequest('/api/auth/verify-otp', {
    method: 'POST',
    body: { userId, otp },
  });

const extractUserId = (payload = {}) =>
  payload?.userId ||
  payload?.id ||
  payload?._id ||
  payload?.data?.userId ||
  payload?.data?.id ||
  payload?.data?._id ||
  payload?.user?._id ||
  payload?.user?.id ||
  payload?.data?.user?._id ||
  payload?.data?.user?.id ||
  '';

const extractResetToken = (payload = {}) =>
  payload?.resetToken ||
  payload?.passwordResetToken ||
  payload?.token ||
  payload?.data?.resetToken ||
  payload?.data?.passwordResetToken ||
  payload?.data?.token ||
  '';

const throwIfActionableResetError = (error) => {
  if (isMissingEndpointError(error)) return false;

  const status = error?.response?.status;
  const message = String(
    error?.data?.error ||
    error?.data?.message ||
    error?.message ||
    ''
  ).toLowerCase();

  if (
    status === 401 ||
    status === 403 ||
    message.includes('invalid otp') ||
    message.includes('wrong otp') ||
    message.includes('incorrect otp') ||
    message.includes('expired otp') ||
    message.includes('otp expired') ||
    message.includes('user not found') ||
    message.includes('not registered') ||
    message.includes('does not exist') ||
    message.includes('no account')
  ) {
    throw error;
  }

  return false;
};

export const requestPasswordResetOtp = async (mobile = '') => {
  const phone = String(mobile || '').replace(/\D/g, '').slice(-10);
  const endpoints = [
    '/api/auth/forgot-password-init',
    '/api/auth/forgot-password',
    '/api/auth/forgot-password/send-otp',
    '/api/auth/password/forgot',
    '/api/auth/reset-password/request',
    '/api/auth/send-reset-otp',
    '/api/auth/send-otp',
  ];
  const payloads = [
    { identifier: phone },
    { mobile: phone },
    { phone },
    { mobile: phone, type: 'forgot-password' },
    { phone, type: 'forgot-password' },
  ].map(compactPayload);

  let lastError = null;
  for (const path of endpoints) {
    for (const body of payloads) {
      try {
        const res = await apiRequest(path, {
          method: 'POST',
          body,
          timeout: 10000,
        });
        return {
          ...res,
          userId: extractUserId(res.data),
          resetToken: extractResetToken(res.data),
        };
      } catch (error) {
        lastError = error;
        throwIfActionableResetError(error);
      }
    }
  }

  throw lastError || new ApiError('Forgot password endpoint is not available.', null, null);
};

export const verifyPasswordResetOtp = async ({
  mobile = '',
  userId = '',
  otp = '',
} = {}) => {
  const phone = String(mobile || '').replace(/\D/g, '').slice(-10);
  // The web app verifies the OTP and updates the password in one backend call:
  // POST /api/auth/forgot-password-verify { userId, otp, newPassword }.
  // Keep this intermediate step local so the final reset call remains the
  // single source of truth and does not hit registration OTP endpoints.
  return {
    data: { success: true, deferred: true, mobile: phone, otp },
    status: 200,
    headers: null,
    userId,
    resetToken: '',
  };
};

export const resetForgotPassword = async ({
  mobile = '',
  userId = '',
  otp = '',
  resetToken = '',
  password = '',
} = {}) => {
  const phone = String(mobile || '').replace(/\D/g, '').slice(-10);
  const nextPassword = String(password || '').trim();
  const endpoints = [
    '/api/auth/forgot-password-verify',
    '/api/auth/reset-password',
    '/api/auth/forgot-password/reset',
    '/api/auth/password/reset',
    '/api/auth/update-password',
    '/api/auth/set-password',
  ];
  const basePayload = {
    mobile: phone,
    phone,
    identifier: phone,
    userId,
    otp,
    resetToken,
    token: resetToken,
    password: nextPassword,
    newPassword: nextPassword,
    confirmPassword: nextPassword,
    password_confirmation: nextPassword,
    type: 'forgot-password',
  };
  const payloads = [
    { userId, otp, newPassword: nextPassword },
    { userId, otp, password: nextPassword },
    { identifier: phone, otp, newPassword: nextPassword },
    basePayload,
    { mobile: phone, userId, otp, password: nextPassword, confirmPassword: nextPassword },
    { mobile: phone, userId, otp, newPassword: nextPassword, confirmPassword: nextPassword },
    { phone, otp, newPassword: nextPassword, confirmPassword: nextPassword },
    { identifier: phone, otp, password: nextPassword },
    { token: resetToken, password: nextPassword, confirmPassword: nextPassword },
    { resetToken, newPassword: nextPassword, confirmPassword: nextPassword },
  ].map(compactPayload);

  let lastError = null;
  for (const path of endpoints) {
    for (const body of payloads) {
      for (const method of ['POST', 'PUT']) {
        try {
          return await apiRequest(path, {
            method,
            body,
            timeout: 10000,
          });
        } catch (error) {
          lastError = error;
          throwIfActionableResetError(error);
        }
      }
    }
  }

  throw lastError || new ApiError('Password reset endpoint is not available.', null, null);
};

export const completeProfile = (data) =>
  apiRequest('/api/auth/complete-profile', {
    method: 'POST',
    body: formDataFrom(data),
  });

export const getProfile = (options = {}) => apiRequest('/api/auth/me', options);

export const deleteAccount = () => apiRequest('/api/auth/delete-account', { method: 'DELETE' });

export const updateProfile = async (data = {}, options = {}) => {
  const imageFile = getProfileImageFile(data);
  const textPayload = withoutProfileImageFields(data);

  if (!imageFile) {
    return apiRequest('/api/auth/profile', {
      method: 'PUT',
      body: options.multipart ? formDataFrom(textPayload, true) : textPayload,
      timeout: 10000,
      ...options,
    });
  }

  let lastUnexpectedFieldError = null;
  for (const field of PROFILE_IMAGE_FIELDS) {
    try {
      return await apiRequest('/api/auth/profile', {
        method: 'PUT',
        body: formDataFrom({
          ...textPayload,
          [field]: imageFile,
        }, true),
        timeout: 45000,
        ...options,
      });
    } catch (error) {
      if (!isUnexpectedUploadFieldError(error)) throw error;
      lastUnexpectedFieldError = error;
    }
  }

  throw lastUnexpectedFieldError || new ApiError('Profile image upload field is not accepted by the backend.', null, null);
};

export const changePassword = async (data) => {
  const endpoints = [
    '/api/auth/change-password',
    '/api/auth/password',
    '/api/user/change-password',
    '/api/users/change-password',
  ];

  let lastError = null;
  for (const path of endpoints) {
    try {
      return await apiRequest(path, {
        method: 'POST',
        body: data,
        timeout: 10000,
      });
    } catch (error) {
      lastError = error;
      const status = error?.response?.status;
      const message = String(error?.message || '').toLowerCase();
      if (status && status !== 404) throw error;
      if (!status && !message.includes('404') && !message.includes('cannot post')) throw error;
    }
  }

  throw lastError || new ApiError('Password change endpoint is not available.', null, null);
};

export const getMaterialCategories = (options = {}) =>
  apiRequest('/api/materials/categories', options);

const unwrapApiList = (payload) => {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.data?.items)) return payload.data.items;
  if (Array.isArray(payload?.data?.subcategories)) return payload.data.subcategories;
  if (Array.isArray(payload?.items)) return payload.items;
  if (Array.isArray(payload?.subcategories)) return payload.subcategories;
  return [];
};

const readApiId = (value) => {
  if (!value) return '';
  if (typeof value === 'object') return String(value._id || value.id || value.value || '');
  return String(value);
};

const withFilteredListPayload = (payload, list) => {
  if (Array.isArray(payload?.data)) return { ...payload, data: list };
  if (Array.isArray(payload?.data?.items)) return { ...payload, data: { ...payload.data, items: list } };
  if (Array.isArray(payload?.data?.subcategories)) return { ...payload, data: { ...payload.data, subcategories: list } };
  if (Array.isArray(payload?.items)) return { ...payload, items: list };
  if (Array.isArray(payload?.subcategories)) return { ...payload, subcategories: list };
  return { ...(payload || {}), data: list };
};

export const getMaterialSubcategories = async (categoryId, options = {}) => {
  try {
    return await apiRequest(`/api/materials/categories/${categoryId}/subcategories`, options);
  } catch (error) {
    if (!isMissingEndpointError(error)) throw error;
  }

  const response = await apiRequest('/api/materials/subcategories', {
    ...options,
    params: {
      ...(options.params || {}),
      categoryId,
    },
  });
  const selectedCategoryId = String(categoryId || '');
  const list = unwrapApiList(response.data).filter((item) =>
    readApiId(item?.categoryId || item?.category) === selectedCategoryId
  );
  return {
    ...response,
    data: withFilteredListPayload(response.data, list),
  };
};

export const getAllMaterialSubcategories = (options = {}) =>
  apiRequest('/api/materials/subcategories', options);

export const getMaterials = (params = {}, options = {}) =>
  apiRequest('/api/materials', { ...options, params });

export const createMaterial = (body, options = {}) =>
  apiRequest('/api/admin/materials', {
    ...options,
    method: 'POST',
    body,
  });

export const getMaterialTags = (params = {}, options = {}) => apiRequest('/api/materials/tags', { ...options, params });

export const downloadMaterial = (id, body = {}) =>
  apiRequest(`/api/materials/${id}/download`, { method: 'POST', body });

export const getDirectDownload = (params = {}) =>
  apiRequest('/api/materials/download-direct', { params });

export const getDownloadJob = (jobId) =>
  apiRequest(`/api/materials/download-job/${jobId}`, { cache: false, timeout: 8000 });

export const getPlans = (options = {}) => apiRequest('/api/plans', options);
export const getAppleBillingCatalog = (options = {}) => apiRequest('/api/payments/apple/catalog', { ...options, cache: false });
export const prepareApplePurchase = (body, options = {}) => apiRequest('/api/payments/apple/begin', { ...options, method: 'POST', body, cache: false });
export const verifyApplePurchase = (body, options = {}) => apiRequest('/api/payments/apple/verify', { ...options, method: 'POST', body, cache: false, timeout: 30000 });

export const createPaymentOrder = (body) =>
  apiRequest('/api/payments/create-order', {
    method: 'POST',
    body,
  });

export const createPaymentSubscription = (body) =>
  apiRequest('/api/payments/create-subscription', {
    method: 'POST',
    body,
  });

export const validatePaymentCoupon = (code) =>
  apiRequest('/api/payments/validate-coupon', {
    method: 'POST',
    body: { code },
  });

export const verifyPaymentOrder = (body) =>
  apiRequest('/api/payments/verify', {
    method: 'POST',
    body,
    timeout: 30000,
  });

export const verifyPaymentSubscription = (body) =>
  apiRequest('/api/payments/verify-subscription', {
    method: 'POST',
    body,
    timeout: 30000,
  });

export const reconcilePayment = (checkout) => apiRequest('/api/payments/reconcile', {
  method: 'POST', cache: false, timeout: 20000,
  body: { reference: checkout?.data?.id, mode: checkout?.mode === 'trial' ? 'trial' : 'direct' },
});
export const cancelPaymentAutopay = () => apiRequest('/api/payments/cancel-autopay', { method: 'POST', cache: false, timeout: 30000, body: {} });

export const getTrainingCategories = (options = {}) =>
  apiRequest('/api/trainings/categories', options);

export const getTrainings = (params = {}, options = {}) =>
  apiRequest('/api/trainings', { params, ...options });

export const getTestimonials = () => apiRequest('/api/testimonials');

export const submitTestimonial = (body) =>
  apiRequest('/api/testimonials', { method: 'POST', body });

export const getBlogs = (params = {}) =>
  apiRequest('/api/blogs', { params });

export const getBlogBySlug = (slug) => apiRequest(`/api/blogs/${slug}`);

export const getSettings = (options = {}) => apiRequest('/api/settings', options);

export const submitContact = (body) =>
  apiRequest('/api/contacts', { method: 'POST', body });

export default {
  get: (path, config = {}) => apiRequest(path, { ...config, method: 'GET' }),
  post: (path, body, config = {}) => apiRequest(path, { ...config, method: 'POST', body }),
  put: (path, body, config = {}) => apiRequest(path, { ...config, method: 'PUT', body }),
  delete: (path, config = {}) => apiRequest(path, { ...config, method: 'DELETE' }),
};
