import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { installWindowMascotBridge } from '../../mascot/bus';
import {
  DEFAULT_CONFIG,
  DEFAULT_OUTFIT,
  loadMascotConfig,
  OutfitPreset,
  randomizeOutfit,
  saveMascotConfig,
} from '../../mascot/storage';
import { MascotBehaviorSettings, MascotConfig, MascotOutfit } from '../../mascot/types';

interface MascotContextValue {
  config: MascotConfig;
  setEnabled: (enabled: boolean) => void;
  setNickname: (nickname: string) => void;
  updateOutfit: (patch: Partial<MascotOutfit>) => void;
  applyPreset: (preset: OutfitPreset) => void;
  randomize: () => void;
  resetAll: () => void;
  updateBehavior: (patch: Partial<MascotBehaviorSettings>) => void;
}

const MascotContext = createContext<MascotContextValue | null>(null);

export const MascotProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [config, setConfig] = useState<MascotConfig>(() => loadMascotConfig());

  useEffect(() => {
    installWindowMascotBridge();
  }, []);

  useEffect(() => {
    saveMascotConfig(config);
  }, [config]);

  const setEnabled = useCallback((enabled: boolean) => {
    setConfig((prev) => ({ ...prev, enabled }));
  }, []);

  const setNickname = useCallback((nickname: string) => {
    setConfig((prev) => ({ ...prev, nickname: nickname.slice(0, 24) }));
  }, []);

  const updateOutfit = useCallback((patch: Partial<MascotOutfit>) => {
    setConfig((prev) => ({
      ...prev,
      outfit: { ...prev.outfit, ...patch },
    }));
  }, []);

  const applyPreset = useCallback((preset: OutfitPreset) => {
    setConfig((prev) => ({
      ...prev,
      outfit: {
        ...preset.outfit,
        accessoryIds: [...preset.outfit.accessoryIds],
        accessoryColors: { ...preset.outfit.accessoryColors },
      },
    }));
  }, []);

  const randomize = useCallback(() => {
    setConfig((prev) => ({
      ...prev,
      outfit: randomizeOutfit(),
    }));
  }, []);

  const resetAll = useCallback(() => {
    setConfig((prev) => ({
      ...DEFAULT_CONFIG,
      enabled: prev.enabled,
      outfit: {
        ...DEFAULT_OUTFIT,
        accessoryIds: [],
        accessoryColors: {},
      },
      behavior: { ...DEFAULT_CONFIG.behavior },
    }));
  }, []);

  const updateBehavior = useCallback((patch: Partial<MascotBehaviorSettings>) => {
    setConfig((prev) => ({
      ...prev,
      behavior: { ...prev.behavior, ...patch },
    }));
  }, []);

  return (
    <MascotContext.Provider
      value={{
        config,
        setEnabled,
        setNickname,
        updateOutfit,
        applyPreset,
        randomize,
        resetAll,
        updateBehavior,
      }}
    >
      {children}
    </MascotContext.Provider>
  );
};

export function useMascot(): MascotContextValue {
  const ctx = useContext(MascotContext);
  if (!ctx) {
    throw new Error('useMascot must be used inside MascotProvider');
  }
  return ctx;
}
