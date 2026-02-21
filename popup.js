// Constants
const API_URL = 'https://api.anthropic.com/api/oauth/usage';
const API_HEADERS = {
  'anthropic-beta': 'oauth-2025-04-20',
  'User-Agent': 'claude-code/2.1.34'
};
const FETCH_TIMEOUT_MS = 15000;
const DEBOUNCE_MS = 2000;

// Views
const views = {
  setup: document.getElementById('setup'),
  usage: document.getElementById('usage'),
  settings: document.getElementById('settings-view'),
  loading: document.getElementById('loading'),
  error: document.getElementById('error')
};

// Elements
const elements = {
  tokenInput: document.getElementById('token-input'),
  saveToken: document.getElementById('save-token'),
  setupStatus: document.getElementById('setup-status'),
  fiveHour: document.getElementById('five-hour'),
  fiveHourBar: document.getElementById('five-hour-bar'),
  fiveHourReset: document.getElementById('five-hour-reset'),
  weekly: document.getElementById('weekly'),
  weeklyBar: document.getElementById('weekly-bar'),
  weeklyReset: document.getElementById('weekly-reset'),
  sonnet: document.getElementById('sonnet'),
  sonnetBar: document.getElementById('sonnet-bar'),
  sonnetReset: document.getElementById('sonnet-reset'),
  extra: document.getElementById('extra'),
  extraBar: document.getElementById('extra-bar'),
  updated: document.getElementById('updated'),
  refresh: document.getElementById('refresh'),
  interval: document.getElementById('interval'),
  settingsBtn: document.getElementById('settings'),
  clearToken: document.getElementById('clear-token'),
  back: document.getElementById('back'),
  retry: document.getElementById('retry'),
  reauth: document.getElementById('reauth'),
  errorTitle: document.getElementById('error-title'),
  errorDetail: document.getElementById('error-detail')
};

// Debounce state
let lastRefreshTime = 0;

// Show a specific view
function showView(name) {
  Object.values(views).forEach(v => v.classList.add('hidden'));
  views[name].classList.remove('hidden');
}

// Get CSS class for usage level
function levelClass(pct) {
  if (pct > 80) return 'level-high';
  if (pct > 50) return 'level-mid';
  return 'level-low';
}

// Set progress bar width and color
function setProgressBar(barEl, pct) {
  barEl.style.width = `${Math.min(pct, 100)}%`;
  barEl.className = 'progress-fill ' + levelClass(pct);
}

// Set value text with color
function setValueWithColor(el, text, pct) {
  el.textContent = text;
  el.className = 'value ' + levelClass(pct);
}

// Format reset time
function formatReset(isoString) {
  if (!isoString) return '';

  try {
    const date = new Date(isoString);
    if (isNaN(date.getTime())) return '';

    const now = new Date();
    const diff = date - now;

    if (diff < 0) return 'resets now';

    const hours = Math.floor(diff / 3600000);
    const mins = Math.floor((diff % 3600000) / 60000);

    if (hours === 0) return `resets in ${mins}m`;
    if (hours < 24) return `resets in ${hours}h ${mins}m`;

    return 'resets ' + date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  } catch {
    return '';
  }
}

// Fetch with timeout
function fetchWithTimeout(url, options, timeoutMs = FETCH_TIMEOUT_MS) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(url, { ...options, signal: controller.signal }).finally(() => clearTimeout(timeout));
}

// Fetch usage from API
async function fetchUsage(token) {
  const response = await fetchWithTimeout(API_URL, {
    headers: {
      'Authorization': `Bearer ${token}`,
      ...API_HEADERS
    }
  });

  if (!response.ok) {
    const err = new Error('API request failed');
    err.status = response.status;
    throw err;
  }
  return response.json();
}

// Show specific error messages based on the error type
function showError(err) {
  let title = 'Failed to fetch usage';
  let detail = '';

  if (err.name === 'AbortError') {
    title = 'Request timed out';
    detail = 'The API did not respond in time. Check your connection and try again.';
  } else if (err.status === 401) {
    title = 'Token expired or invalid';
    detail = 'Your OAuth token is no longer valid. Please re-enter a fresh token.';
  } else if (err.status === 429) {
    title = 'Rate limited';
    detail = 'Too many requests. Try increasing the refresh interval in settings.';
  } else if (err.status >= 500) {
    title = 'Anthropic API error';
    detail = 'The API returned a server error. This is usually temporary — try again shortly.';
  } else if (err.message === 'Failed to fetch' || err.name === 'TypeError') {
    title = 'Network error';
    detail = 'Could not connect to the API. Check your internet connection.';
  }

  elements.errorTitle.textContent = title;
  elements.errorDetail.textContent = detail;
  showView('error');
}

// Update UI with usage data
function updateUI(data) {
  // 5-hour
  if (data.five_hour) {
    const pct = Math.round(data.five_hour.utilization);
    setValueWithColor(elements.fiveHour, `${pct}%`, pct);
    setProgressBar(elements.fiveHourBar, pct);
    elements.fiveHourReset.textContent = formatReset(data.five_hour.resets_at);
    chrome.action.setBadgeText({ text: `${pct}%` });
    chrome.action.setBadgeBackgroundColor({ color: pct > 80 ? '#e57373' : pct > 50 ? '#ffb74d' : '#81c784' });
  }

  // Weekly
  if (data.seven_day) {
    const pct = Math.round(data.seven_day.utilization);
    setValueWithColor(elements.weekly, `${pct}%`, pct);
    setProgressBar(elements.weeklyBar, pct);
    elements.weeklyReset.textContent = formatReset(data.seven_day.resets_at);
  }

  // Sonnet
  if (data.seven_day_sonnet) {
    const pct = Math.round(data.seven_day_sonnet.utilization);
    setValueWithColor(elements.sonnet, `${pct}%`, pct);
    setProgressBar(elements.sonnetBar, pct);
    elements.sonnetReset.textContent = formatReset(data.seven_day_sonnet.resets_at);
  } else {
    elements.sonnet.textContent = '--';
    elements.sonnet.className = 'value';
    elements.sonnetBar.style.width = '0%';
    elements.sonnetReset.textContent = '';
  }

  // Extra usage
  if (data.extra_usage && data.extra_usage.is_enabled) {
    const used = (data.extra_usage.used_credits / 100).toFixed(2);
    const limit = Math.round(data.extra_usage.monthly_limit / 100);
    const pct = Math.round(data.extra_usage.utilization);
    setValueWithColor(elements.extra, `$${used}/$${limit} (${pct}%)`, pct);
    setProgressBar(elements.extraBar, pct);
  } else {
    elements.extra.textContent = '--';
    elements.extra.className = 'value';
    elements.extraBar.style.width = '0%';
  }

  // Updated time
  elements.updated.textContent = new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });

  showView('usage');
}

// Load and refresh data — uses cached data first, then fetches fresh
async function loadData() {
  const { token, cachedUsage, lastFetch } = await chrome.storage.local.get(['token', 'cachedUsage', 'lastFetch']);

  if (!token) {
    showView('setup');
    return;
  }

  // Show cached data immediately if available and recent (< 10 minutes old)
  if (cachedUsage && lastFetch && (Date.now() - lastFetch < 600000)) {
    updateUI(cachedUsage);
  } else {
    showView('loading');
  }

  try {
    const data = await fetchUsage(token);
    await chrome.storage.local.set({ cachedUsage: data, lastFetch: Date.now() });
    updateUI(data);
  } catch (err) {
    // If we already showed cached data, don't switch to error view
    if (cachedUsage && lastFetch && (Date.now() - lastFetch < 600000)) {
      console.warn('Refresh failed, showing cached data:', err);
      return;
    }
    console.error('Fetch error:', err);
    showError(err);
  }
}

// Show setup status message
function setSetupStatus(text, type) {
  elements.setupStatus.textContent = text;
  elements.setupStatus.className = `setup-status ${type}`;
}

// Save token — validates by testing the API before storing
elements.saveToken.addEventListener('click', async () => {
  let token = elements.tokenInput.value.trim();

  // Try to parse as JSON (in case they pasted the whole credentials file)
  try {
    const parsed = JSON.parse(token);
    if (parsed.claudeAiOauth?.accessToken) {
      token = parsed.claudeAiOauth.accessToken;
    }
  } catch {
    // Not JSON, use as-is
  }

  if (!token.startsWith('sk-ant-')) {
    setSetupStatus('Invalid token. Should start with sk-ant-', 'error');
    return;
  }

  // Validate the token by making a test API call
  elements.saveToken.disabled = true;
  setSetupStatus('Validating token...', 'validating');

  try {
    await fetchUsage(token);
    await chrome.storage.local.set({ token });
    chrome.runtime.sendMessage({ action: 'refresh' });
    setSetupStatus('', 'hidden');
    loadData();
  } catch (err) {
    if (err.status === 401) {
      setSetupStatus('Token is invalid or expired. Please try a fresh token.', 'error');
    } else if (err.name === 'AbortError') {
      setSetupStatus('Validation timed out. Saving token anyway...', 'validating');
      // Save anyway — might be a temporary network issue
      await chrome.storage.local.set({ token });
      chrome.runtime.sendMessage({ action: 'refresh' });
      loadData();
    } else {
      setSetupStatus('Could not validate (network issue). Saving token anyway...', 'validating');
      await chrome.storage.local.set({ token });
      chrome.runtime.sendMessage({ action: 'refresh' });
      loadData();
    }
  } finally {
    elements.saveToken.disabled = false;
  }
});

// Enter key to save token
elements.tokenInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    elements.saveToken.click();
  }
});

// Refresh button with debouncing
elements.refresh.addEventListener('click', () => {
  const now = Date.now();
  if (now - lastRefreshTime < DEBOUNCE_MS) {
    return; // Debounce: ignore rapid clicks
  }
  lastRefreshTime = now;

  elements.refresh.disabled = true;
  setTimeout(() => { elements.refresh.disabled = false; }, DEBOUNCE_MS);

  chrome.runtime.sendMessage({ action: 'refresh' });
  loadData();
});

// Interval change
elements.interval.addEventListener('change', async () => {
  const interval = parseInt(elements.interval.value);
  await chrome.storage.local.set({ interval });
  chrome.runtime.sendMessage({ action: 'updateInterval', interval });
});

// Settings button
elements.settingsBtn.addEventListener('click', () => showView('settings'));

// Back button
elements.back.addEventListener('click', () => loadData());

// Clear token
elements.clearToken.addEventListener('click', async () => {
  await chrome.storage.local.remove(['token', 'cachedUsage', 'lastFetch', 'lastError', 'notifiedLimits']);
  chrome.action.setBadgeText({ text: '' });
  showView('setup');
});

// Retry
elements.retry.addEventListener('click', () => loadData());

// Re-auth
elements.reauth.addEventListener('click', async () => {
  await chrome.storage.local.remove(['token', 'cachedUsage', 'lastFetch', 'lastError']);
  showView('setup');
});

// Load saved interval
chrome.storage.local.get('interval').then(({ interval }) => {
  if (interval) {
    elements.interval.value = interval.toString();
  }
});

// Initial load
loadData();
