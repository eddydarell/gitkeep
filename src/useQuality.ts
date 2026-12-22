import { useEffect, useState } from "react";
import { parseProfile, powerSourceFromBattery, QUALITY_KEY, type PowerSource, type QualityProfile } from "./quality";

interface BatteryManager extends EventTarget { charging: boolean; level: number }
interface BatteryNavigator extends Navigator { getBattery?: () => Promise<BatteryManager> }
interface TauriWindow extends Window {
  __TAURI__?: { core: { invoke: <T>(command: string) => Promise<T> } };
}

export function useQuality() {
  const [profile, setProfile] = useState<QualityProfile>(() => {
    try { return parseProfile(localStorage.getItem(QUALITY_KEY)); } catch { return "auto"; }
  });
  const [power, setPower] = useState<PowerSource>("unknown");

  useEffect(() => {
    try { localStorage.setItem(QUALITY_KEY, profile); } catch { /* Storage can be disabled. */ }
  }, [profile]);

  useEffect(() => {
    let active = true;
    let battery: BatteryManager | undefined;
    let timer: ReturnType<typeof setInterval> | undefined;
    const updateBattery = () => { if (active && battery) setPower(powerSourceFromBattery(battery.charging, battery.level)); };
    const tauri = (window as TauriWindow).__TAURI__;
    if (tauri) {
      const update = () => void tauri.core.invoke<PowerSource>("power_source")
        .then((source) => { if (active) setPower(source === "battery" || source === "plugged-in" ? source : "unknown"); })
        .catch(() => { if (active) setPower("unknown"); });
      update();
      timer = setInterval(update, 30_000);
    } else {
      void (navigator as BatteryNavigator).getBattery?.().then((result) => {
        if (!active) return;
        battery = result;
        updateBattery();
        battery.addEventListener("chargingchange", updateBattery);
      }).catch(() => undefined);
    }
    return () => {
      active = false;
      if (timer) clearInterval(timer);
      battery?.removeEventListener("chargingchange", updateBattery);
    };
  }, []);

  return { profile, setProfile, power };
}
