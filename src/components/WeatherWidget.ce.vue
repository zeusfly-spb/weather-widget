<template>
  <div
    :class="rootClasses"
    role="region"
    :aria-label="ariaLabel"
    :data-theme="theme"
  >
    <div class="ww-header">
      <div><strong>{{ resolvedTitle }}</strong></div>
      <div class="ww-controls">
        <button class="ww-gear" type="button" @click="toggleMode" :aria-pressed="mode==='edit'">
          ⚙️
        </button>
        <button class="ww-btn" type="button" @click="refreshAll" :disabled="loading || !apiReady">
          Refresh
        </button>
      </div>
    </div>
    <slot name="hint"></slot>

    <div v-if="mode==='view'">
      <div class="ww-cities" v-if="cityEntries.length">
        <div class="ww-city" v-for="(c,idx) in cityEntries" :key="c.id">
          <div style="display:flex;align-items:center;">
            <div style="margin-right:8px;">🌤</div>
            <div>
              <div><strong>{{ c.name }}</strong></div>
              <div style="font-size:13px;color:#555;">{{ c.weather ? (Math.round(c.weather.main.temp) + '°C, ' + c.weather.weather[0].description) : '—' }}</div>
            </div>
          </div>
          <div style="display:flex;gap:8px;align-items:center;">
            <button class="ww-btn" @click="removeCity(idx)" title="Remove">✖</button>
          </div>
        </div>
      </div>
      <div v-else class="ww-empty">No cities configured. Click the gear to add.</div>
      <div class="ww-footer">
        <slot />
        <small v-if="lastUpdated" class="ww-updated" aria-live="polite">
          Updated {{ formatUpdated(lastUpdated) }}
        </small>
      </div>
    </div>

    <div v-else class="ww-edit">
      <div class="ww-form">
        <label class="sr-only" :for="inputId">City name</label>
        <input
          :id="inputId"
          v-model="inputCity"
          placeholder="City name (e.g. London)"
          :disabled="loading || !apiReady"
        />
        <button class="ww-btn" type="button" @click="addCity" :disabled="loading || !apiReady">
          Add
        </button>
      </div>
      <div class="ww-error" role="alert" v-if="error">{{ error }}</div>

      <div class="ww-cities" v-if="cityEntries.length">
        <div class="ww-city" v-for="(c,idx) in cityEntries" :key="c.id">
          <div style="display:flex;align-items:center;">
            <div class="ww-draggable">≡</div>
            <div>
              <div><strong>{{ c.name }}</strong></div>
              <div style="font-size:13px;color:#555;">{{ c.weather ? (Math.round(c.weather.main.temp) + '°C') : '—' }}</div>
            </div>
          </div>
          <div style="display:flex;gap:8px;align-items:center;">
            <button class="ww-btn" @click="moveUp(idx)" title="Move up">▲</button>
            <button class="ww-btn" @click="moveDown(idx)" title="Move down">▼</button>
            <button class="ww-btn" @click="removeCity(idx)" title="Remove">✖</button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script lang="ts">
import { defineComponent, reactive, toRefs, onMounted, watch, computed, onBeforeUnmount } from 'vue';
import type { PropType } from 'vue';

interface CityEntry {
  id: number;
  name: string;
  weather: Record<string, any> | null;
}

interface StoredConfig {
  cities: Array<{ name: string }>;
}

const API_BASE = 'https://api.openweathermap.org/data/2.5';
const GEO_BASE = 'https://api.openweathermap.org/geo/1.0';

function parseCities(value: unknown): string[] {
  if (!value) return [];
  if (Array.isArray(value)) {
    return value.map((c) => (typeof c === 'string' ? c : (c as any)?.name)).filter(Boolean) as string[];
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return [];
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed.map((entry) => (typeof entry === 'string' ? entry : entry?.name)).filter(Boolean) as string[];
      }
    } catch (_) {
    }
    return trimmed.split(',').map((c) => c.trim()).filter(Boolean);
  }
  return [];
}

function safeLoad(key: string): StoredConfig | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch (_) {
    return null;
  }
}

function safeSave(key: string, value: StoredConfig) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (_) {
  }
}

export default defineComponent({
  name: 'WeatherWidget',
  props: {
    title: { type: String, default: 'Weather' },
    theme: { type: String, default: 'light' },
    cities: { type: [Array, String] as PropType<string[] | string>, default: () => [] },
    apiKey: { type: String, default: '' },
    storageKey: { type: String, default: 'weather_widget_config_v1' },
    persist: { type: Boolean, default: true },
    autoGeolocate: { type: Boolean, default: true },
    refreshInterval: { type: Number, default: 0 }
  },
  emits: ['mode-change', 'city-add', 'city-remove', 'city-refresh', 'config-change', 'error'],
  setup(props, { emit }) {
    const state = reactive({
      mode: 'view',
      cityEntries: [] as CityEntry[],
      inputCity: '',
      loading: false,
      error: null as string | null,
      lastUpdated: null as number | null
    });

    const initialCities = parseCities(props.cities);
    const apiReady = computed(() => Boolean(props.apiKey || (window as any).__OPENWEATHER_API_KEY__));
    const resolvedTitle = computed(() => props.title || 'Weather');
    const theme = computed(() => props.theme || 'light');
    const ariaLabel = computed(() => `${resolvedTitle.value} widget`);
    const rootClasses = computed(() => ['ww-root', `ww-theme-${theme.value}`]);

    function emitError(message: string) {
      state.error = message;
      emit('error', { message });
    }

    function persistConfig() {
      if (!props.persist) return;
      safeSave(props.storageKey, {
        cities: state.cityEntries.map((c) => ({ name: c.name }))
      });
      emit('config-change', { cities: state.cityEntries.map((c) => c.name) });
    }

    async function fetchJSON(url: string) {
      const response = await fetch(url);
      if (!response.ok) throw new Error('Fetch failed');
      return await response.json();
    }

    function getApiKey(): string {
      return props.apiKey || (window as any).__OPENWEATHER_API_KEY__ || '';
    }

    async function fetchWeatherByCoords(lat: number, lon: number) {
      const key = getApiKey();
      if (!key) throw new Error('API key is required');
      const url = `${API_BASE}/weather?lat=${lat}&lon=${lon}&units=metric&appid=${key}`;
      return await fetchJSON(url);
    }

    async function fetchCoordsByCity(city: string) {
      const key = getApiKey();
      if (!key) throw new Error('API key is required');
      const url = `${GEO_BASE}/direct?q=${encodeURIComponent(city)}&limit=1&appid=${key}`;
      const arr = await fetchJSON(url);
      return arr[0];
    }

    async function fetchWeatherByCityName(city: string) {
      const geo = await fetchCoordsByCity(city);
      if (!geo) throw new Error('City not found');
      return await fetchWeatherByCoords(geo.lat, geo.lon);
    }

    function applyCityNames(names: string[]) {
      state.cityEntries = names.map((name, idx) => ({
        id: Date.now() + idx,
        name,
        weather: null
      }));
    }

    async function hydrateCities() {
      if (!state.cityEntries.length) return;
      for (let i = 0; i < state.cityEntries.length; i++) {
        try {
          const weather = await fetchWeatherByCityName(state.cityEntries[i].name);
          state.cityEntries[i].weather = weather;
        } catch (error: any) {
          emitError(error?.message || 'Failed to load weather');
        }
      }
      state.lastUpdated = Date.now();
      emit('city-refresh', { cities: state.cityEntries.map((c) => c.name) });
    }

    async function bootstrap() {
      if (props.persist) {
        const saved = safeLoad(props.storageKey);
        if (saved?.cities?.length) {
          applyCityNames(saved.cities.map((c) => c.name));
          await hydrateCities();
          return;
        }
      }
      if (initialCities.length) {
        applyCityNames(initialCities);
        await hydrateCities();
        persistConfig();
        return;
      }
      if (props.autoGeolocate && navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(
          async (pos) => {
            try {
              const weather = await fetchWeatherByCoords(pos.coords.latitude, pos.coords.longitude);
              state.cityEntries = [{ id: Date.now(), name: weather.name, weather }];
              state.lastUpdated = Date.now();
              persistConfig();
            } catch (err: any) {
              emitError(err?.message || 'Geolocation fetch failed');
            }
          },
          () => {},
          { timeout: 5000 }
        );
      }
    }

    let refreshTimer: number | null = null;
    function setupAutoRefresh() {
      if (refreshTimer) {
        clearInterval(refreshTimer);
        refreshTimer = null;
      }
      if (props.refreshInterval > 0) {
        refreshTimer = window.setInterval(() => {
          refreshAll();
        }, props.refreshInterval * 1000);
      }
    }

    onMounted(() => {
      bootstrap();
      setupAutoRefresh();
    });

    onBeforeUnmount(() => {
      if (refreshTimer) clearInterval(refreshTimer);
    });

    watch(
      () => props.cities,
      (newVal) => {
        if (!props.persist) {
          const parsed = parseCities(newVal as any);
          if (parsed.length) {
            applyCityNames(parsed);
            hydrateCities();
          }
        }
      }
    );

    watch(
      () => props.refreshInterval,
      () => setupAutoRefresh()
    );

    function toggleMode() {
      state.mode = state.mode === 'view' ? 'edit' : 'view';
      emit('mode-change', { mode: state.mode });
    }

    async function addCity() {
      if (!state.inputCity) return;
      state.loading = true;
      state.error = null;
      try {
        const weather = await fetchWeatherByCityName(state.inputCity);
        state.cityEntries.push({ id: Date.now(), name: weather.name, weather });
        state.inputCity = '';
        state.lastUpdated = Date.now();
        persistConfig();
        emit('city-add', { name: weather.name });
      } catch (err: any) {
        emitError(err?.message || 'Failed to add city');
      } finally {
        state.loading = false;
      }
    }

    function removeCity(idx: number) {
      const removed = state.cityEntries.splice(idx, 1)[0];
      persistConfig();
      if (removed) emit('city-remove', { name: removed.name });
    }

    async function refreshAll() {
      if (!state.cityEntries.length) return;
      state.loading = true;
      state.error = null;
      try {
        await hydrateCities();
        persistConfig();
      } catch (err: any) {
        emitError(err?.message || 'Failed to refresh');
      } finally {
        state.loading = false;
      }
    }

    function moveUp(idx: number) {
      if (idx <= 0) return;
      const entry = state.cityEntries.splice(idx, 1)[0];
      state.cityEntries.splice(idx - 1, 0, entry);
      persistConfig();
    }

    function moveDown(idx: number) {
      if (idx >= state.cityEntries.length - 1) return;
      const entry = state.cityEntries.splice(idx, 1)[0];
      state.cityEntries.splice(idx + 1, 0, entry);
      persistConfig();
    }

    function formatUpdated(timestamp: number) {
      return new Intl.DateTimeFormat(undefined, {
        hour: '2-digit',
        minute: '2-digit'
      }).format(new Date(timestamp));
    }

    const inputId = 'ww-input-' + Math.random().toString(36).slice(2);

    return {
      ...toRefs(state),
      inputId,
      resolvedTitle,
      rootClasses,
      ariaLabel,
      apiReady,
      formatUpdated,
      theme,
      toggleMode,
      addCity,
      removeCity,
      refreshAll,
      moveUp,
      moveDown
    };
  }
});
</script>

<style lang="scss">
.ww-root {
  font-family: system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial;
  width: 320px;
  border: 1px solid #e6e6e6;
  border-radius: 8px;
  box-shadow: 0 2px 8px rgba(0,0,0,0.06);
  padding: 10px;
  background: #fff;
}
.ww-header { display:flex; justify-content:space-between; align-items:center; }
.ww-cities { margin-top:10px; display:flex; flex-direction:column; gap:8px; }
.ww-city { display:flex; justify-content:space-between; align-items:center; padding:8px; border-radius:6px; background:#fafafa; border:1px solid #f0f0f0; }
.ww-controls { display:flex; gap:8px; align-items:center; }
.ww-gear { cursor:pointer; border:none; background:transparent; font-size:18px; }
.ww-form { display:flex; gap:8px; margin-top:10px; }
.ww-form input { flex:1; padding:6px; border-radius:4px; border:1px solid #ccc; }
.ww-btn { padding:6px 10px; border-radius:4px; border:1px solid #888; background:#f5f5f5; cursor:pointer; }
.ww-draggable { cursor:grab; padding:4px 6px; background:#eee; border-radius:4px; margin-right:8px; user-select:none; }
.ww-empty { color:#666; font-size:14px; padding:8px; }
.ww-footer { margin-top:12px; font-size:12px; color:#666; display:flex; justify-content:space-between; align-items:center; gap:8px; }
.ww-updated { color:#555; }
.ww-error { margin-top:8px; color:#a00; }
.ww-theme-dark { background:#1f2329; border-color:#2d3138; color:#f5f5f5; }
.ww-theme-dark .ww-city { background:#2a2f37; border-color:#3a3f49; }
.ww-theme-dark .ww-btn { background:#343944; color:#f5f5f5; border-color:#4a4f5b; }
.sr-only {
  position:absolute;
  width:1px;
  height:1px;
  padding:0;
  margin:-1px;
  overflow:hidden;
  clip:rect(0,0,0,0);
  white-space:nowrap;
  border:0;
}
</style>
