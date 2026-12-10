import type { Theme } from '../ui/theme';
import type { Scene, SceneFactory } from './types';

const registry = new Map<string, SceneFactory>();

export function registerScene(id: Theme | string, factory: SceneFactory): void {
  registry.set(id, factory);
}

export function createScene(id: Theme | string): Scene | null {
  const factory = registry.get(id);
  return factory ? factory() : null;
}

export function hasScene(id: Theme | string): boolean {
  return registry.has(id);
}

export function getRegisteredSceneIds(): string[] {
  return Array.from(registry.keys());
}
