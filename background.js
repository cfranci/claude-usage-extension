// Background service worker for Claude Usage Tracker

const ALARM_NAME = 'refresh-usage';
const DEFAULT_INTERVAL = 5; // minutes
const API_URL = 'https://api.anthropic.com/api/oauth/usage';
const API_HEADERS = {
  'anthropic-beta': 'oauth-2025-04-20',
  'User-Agent': 'claude-code/2.1.34'
};
const FETCH_TIMEOUT_MS = 15000;
const NOTIFICATION_THRESHOLD = 80;

// Fetch with timeout
function fetchWithTimeout(url, options, timeoutMs = FETCH_TIMEOUT_MS) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(url, { ...options, signal: controller.signal }).finally(() => clearTimeout(timeout));
}

// Fetch usage from API
async function fetchUsage() {
  const { token } = await chrome.storage.local.get('token');
  if (!token) {
    chrome.action.setBadgeText({ text: '' });
    return null;
  }

  try {
    const response = await fetchWithTimeout(API_URL, {
      headers: {
        'Authorization': `Bearer ${token}`,
        ...API_HEADERS
      }
    });

    if (!response.ok) {
      const errorInfo = { status: response.status, timestamp: Date.now() };
      await chrome.storage.local.set({ lastError: errorInfo });
      chrome.action.setBadgeText({ text: '!' });
      chrome.action.setBadgeBackgroundColor({ color: '#e57373' });
      return null;
    }

    const data = await response.json();

    // Clear any previous error
    await chrome.storage.local.remove('lastError');

    // Update badge with 5-hour usage
    if (data.five_hour) {
      const pct = Math.round(data.five_hour.utilization);
      chrome.action.setBadgeText({ text: `${pct}%` });

      if (pct > 80) {
        chrome.action.setBadgeBackgroundColor({ color: '#e57373' });
      } else if (pct > 50) {
        chrome.action.setBadgeBackgroundColor({ color: '#ffb74d' });
      } else {
        chrome.action.setBadgeBackgroundColor({ color: '#81c784' });
      }

      // Check if we should notify about high usage
      checkAndNotify(data);
    }

    // Store last fetch time and cache the response for the popup
    await chrome.storage.local.set({
      lastFetch: Date.now(),
      cachedUsage: data
    });

    return data;
  } catch (err) {
    const errorInfo = {
      status: err.name === 'AbortError' ? 'timeout' : 'network',
      timestamp: Date.now()
    };
    await chrome.storage.local.set({ lastError: errorInfo });

    console.error('Fetch error:', err);
    chrome.action.setBadgeText({ text: '!' });
    chrome.action.setBadgeBackgroundColor({ color: '#e57373' });
    return null;
  }
}

// Check usage thresholds and send notifications
async function checkAndNotify(data) {
  const { notifiedLimits = {} } = await chrome.storage.local.get('notifiedLimits');

  const limits = [
    { key: 'five_hour', label: '5-hour session', data: data.five_hour },
    { key: 'seven_day', label: 'Weekly', data: data.seven_day }
  ];

  for (const limit of limits) {
    if (!limit.data) continue;
    const pct = Math.round(limit.data.utilization);

    if (pct >= NOTIFICATION_THRESHOLD) {
      // Only notify once per reset period
      const resetKey = `${limit.key}_${limit.data.resets_at}`;
      if (notifiedLimits[resetKey]) continue;

      try {
        chrome.notifications.create(`usage-${limit.key}`, {
          type: 'basic',
          iconUrl: 'icons/icon128.png',
          title: 'Claude Usage Alert',
          message: `${limit.label} usage is at ${pct}%. Resets ${formatResetShort(limit.data.resets_at)}.`
        });
      } catch (e) {
        // Notifications may not be available in all contexts
      }

      notifiedLimits[resetKey] = true;
      await chrome.storage.local.set({ notifiedLimits });
    }
  }
}

// Short reset time format for notifications
function formatResetShort(isoString) {
  if (!isoString) return 'soon';
  try {
    const diff = new Date(isoString) - new Date();
    if (diff < 0) return 'now';
    const hours = Math.floor(diff / 3600000);
    const mins = Math.floor((diff % 3600000) / 60000);
    if (hours === 0) return `in ${mins}m`;
    return `in ${hours}h ${mins}m`;
  } catch {
    return 'soon';
  }
}

// Set up alarm for periodic refresh
async function setupAlarm() {
  const { interval } = await chrome.storage.local.get('interval');
  const minutes = interval ? interval / 60 : DEFAULT_INTERVAL;

  await chrome.alarms.clear(ALARM_NAME);

  chrome.alarms.create(ALARM_NAME, {
    periodInMinutes: minutes
  });
}

// Handle alarm
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) {
    fetchUsage();
  }
});

// Handle messages from popup
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === 'refresh') {
    fetchUsage().then(data => sendResponse(data));
    return true; // keep channel open for async response
  } else if (message.action === 'updateInterval') {
    setupAlarm();
  }
});

// Initialize on install/update
chrome.runtime.onInstalled.addListener(() => {
  setupAlarm();
  fetchUsage();
});

// Initialize on startup
chrome.runtime.onStartup.addListener(() => {
  setupAlarm();
  fetchUsage();
});

// Initial fetch when service worker starts
setupAlarm();
fetchUsage();
