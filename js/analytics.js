// Anonymous play analytics for the GitHub Pages build (PostHog).
// Paste your PostHog "Project API key" (starts with phc_) below. Empty means nothing is sent.
const KEY = '';
const HOST = 'https://us.i.posthog.com'; // use https://eu.i.posthog.com for an EU project

// A new random id for each visit. No names, no cookies, no typed text.
const visit = Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
const opened = Date.now();

export function track(event, props = {}) {
  if (!KEY) return;
  try {
    fetch(HOST + '/i/v0/e/', {
      method: 'POST',
      keepalive: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: KEY,
        event,
        distinct_id: visit,
        properties: { ...props, touch: navigator.maxTouchPoints > 0, width: innerWidth, $process_person_profile: false },
      }),
    }).catch(() => {});
  } catch (e) {}
}

track('game_opened');
addEventListener('pagehide', () => track('game_left', { seconds: Math.round((Date.now() - opened) / 1000) }));
addEventListener('error', (e) => track('game_error', { message: String(e.message).slice(0, 200) }));
