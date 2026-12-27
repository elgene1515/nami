// Entry point. The crypto polyfill must load before anything makes an ID.
import './src/polyfills';
import { registerRootComponent } from 'expo';
import App from './App';

registerRootComponent(App);
