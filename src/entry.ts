import { defineCustomElement } from 'vue';
import WeatherWidget from './components/WeatherWidget.ce.vue';

const CE = defineCustomElement(WeatherWidget as any);
if (!customElements.get('weather-widget')) {
  customElements.define('weather-widget', CE);
}

export default {
  version: '0.1.0'
};
