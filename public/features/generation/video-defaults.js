const modelDurations = Object.freeze({
  'minimax-h3-15s': 10,
  'seedance-2.0': 15,
  'wan-3.0-value': 15,
  'happywan': 15,
  'happywan-value': 15,
  'muse-2.0': 10,
  'muse-2.0-value': 10,
  'seedance-2.0-value': 15,
  'seedance-2.0-mini-value': 15,
  'seedance-2.0-fast-value': 15,
  'seedance-2.5-value': 30,
  'seedance-2.5': 30,
  'seedance-2.5-slow': 30,
  'seedance-2.5-flash': 30,
  'magi-2': 30,
  'seedance-2.5-flash-value': 30,
  'magi-2-value': 30,
  'seedance-2.6': 15,
  'seedance-2.6-value': 15,
  'seedance-2.6-flash': 15,
  'seedance-2.6-flash-value': 15,
});

export function defaultVideoDuration(modelId, durations = [], fallback = durations[0] || 0) {
  const preferred = modelDurations[modelId] ?? fallback;
  return durations.some(value => Number(value) === Number(preferred)) ? Number(preferred) : Number(durations[0] || 0);
}
