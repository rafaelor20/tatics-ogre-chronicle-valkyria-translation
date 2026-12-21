import type { WorkbenchBridge } from './preload/preload';

declare global {
  interface Window {
    workbench?: WorkbenchBridge;
  }
}
