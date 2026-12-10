/* Copyright (c) 2026 Simon C.-Y. Wong. All rights reserved. */
/* Hallmark · pre-emit critique: P5 H5 E5 S4 R5 V4 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BottomSheetDrawer } from '../overlays/BottomSheetDrawer';
import { HydrationMeterBar, useAnimatedNumber } from './HydrationMeterBar';
import type { DailyCareLog, PetProfile } from '../../services/carelinkStore';

interface DocumentPipApi {
  requestWindow: (opts: { width: number; height: number }) => Promise<Window>;
}

export interface DesktopWidgetsDrawerProps {
  open: boolean;
  onClose: () => void;
  selectedPet: PetProfile;
  careLog: DailyCareLog;
  latestFgsScore: number;
  pinnedInAppWidget: boolean;
  onToggleInAppWidget: (pinned: boolean) => void;
  onQuickAddWater: (amountMl: number) => void;
  onOpenCameraFgs: () => void;
  onInstallApp?: () => void;
  canInstallPwa?: boolean;
  onNotify?: (msg: string, detail?: string) => void;
}

export const DesktopWidgetsDrawer: React.FC<DesktopWidgetsDrawerProps> = ({
  open,
  onClose,
  selectedPet,
  careLog,
  latestFgsScore,
  pinnedInAppWidget,
  onToggleInAppWidget,
  onQuickAddWater,
  onOpenCameraFgs,
  onInstallApp,
  canInstallPwa = false,
  onNotify,
}) => {
  const pipWindowRef = useRef<Window | null>(null);
  const [pipOpen, setPipOpen] = useState(false);
  const animatedWaterMl = useAnimatedNumber(careLog.water_ml, 480);

  const waterPct = Math.min(
    100,
    Math.round((careLog.water_ml / Math.max(1, careLog.water_target_ml)) * 100)
  );
  const fgsBadgeLabel =
    latestFgsScore >= 4
      ? `${latestFgsScore}/10 警示`
      : latestFgsScore >= 2
      ? `${latestFgsScore}/10 觀察`
      : `${latestFgsScore}/10 安全`;

  const renderPipContent = useCallback(
    (win: Window): void => {
      const doc = win.document;
      if (!doc.body) return;
      const pctEl = doc.getElementById('pp-pip-pct');
      const barEl = doc.getElementById('pp-pip-bar');
      const valEl = doc.getElementById('pp-pip-val');
      const fgsEl = doc.getElementById('pp-pip-fgs');
      const nameEl = doc.getElementById('pp-pip-name');
      if (pctEl) pctEl.textContent = `${waterPct}%`;
      if (barEl) {
        barEl.style.width = `${waterPct}%`;
        barEl.classList.remove('is-surging');
        void barEl.offsetWidth;
        barEl.classList.add('is-surging');
      }
      if (valEl) valEl.textContent = `${careLog.water_ml} / ${careLog.water_target_ml} ml`;
      if (fgsEl) fgsEl.textContent = `FGS ${fgsBadgeLabel}`;
      if (nameEl) nameEl.textContent = `${selectedPet.short_name || selectedPet.name} · 桌面小工具`;
    },
    [careLog.water_ml, careLog.water_target_ml, waterPct, fgsBadgeLabel, selectedPet]
  );

  useEffect(() => {
    if (pipOpen && pipWindowRef.current && !pipWindowRef.current.closed) {
      renderPipContent(pipWindowRef.current);
    }
  }, [pipOpen, renderPipContent]);

  const launchFloatingDesktopWidget = async (): Promise<void> => {
    const pipApi = (window as unknown as { documentPictureInPicture?: DocumentPipApi })
      .documentPictureInPicture;

    if (!pipApi) {
      const next = !pinnedInAppWidget;
      onToggleInAppWidget(next);
      onNotify?.(
        next ? '已釘選迷你桌面懸浮卡片' : '已收合迷你懸浮卡片',
        next ? '可隨時點擊 +50ml 喝水或一鍵開啟相機快篩' : undefined
      );
      if (next) onClose();
      return;
    }

    if (pipWindowRef.current && !pipWindowRef.current.closed) {
      pipWindowRef.current.focus();
      return;
    }

    try {
      const pipWin = await pipApi.requestWindow({ width: 332, height: 214 });
      pipWindowRef.current = pipWin;
      setPipOpen(true);

      pipWin.document.head.innerHTML = `
        <meta charset="UTF-8" />
        <title>PetPulse AI Widget</title>
        <style>
          * { box-sizing: border-box; margin: 0; padding: 0; font-family: 'Noto Sans TC', sans-serif; }
          body { background: #13181D; color: #F4F4F5; padding: 14px; display: flex; flex-direction: column; justify-content: space-between; height: 100vh; }
          .top { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
          .title { font-size: 13px; font-weight: 700; color: #4DEBA9; }
          .badge { background: rgba(77,235,169,0.16); color: #4DEBA9; padding: 3px 8px; border-radius: 99px; font-size: 11px; font-weight: 700; }
          .card { background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.12); border-radius: 14px; padding: 10px 12px; }
          .row { display: flex; justify-content: space-between; font-size: 12px; margin-bottom: 6px; }
          .track { width: 100%; height: 10px; border-radius: 99px; background: rgba(255,255,255,0.12); overflow: hidden; }
          .fill { position: relative; height: 100%; border-radius: 99px; background: linear-gradient(90deg, #0284C7, #38BDF8, #4DEBA9); overflow: hidden; transition: width 0.68s cubic-bezier(0.22, 1, 0.36, 1); }
          .fill::after { content: ''; position: absolute; inset: 0; width: 200%; background: linear-gradient(105deg, transparent 0%, rgba(255,255,255,0.28) 25%, transparent 50%, rgba(255,255,255,0.24) 75%, transparent 100%); animation: ppWave 2.4s linear infinite; }
          .fill.is-surging { box-shadow: 0 0 12px rgba(77,235,169,0.55); }
          @keyframes ppWave { from { transform: translateX(-50%); } to { transform: translateX(0%); } }
          .actions { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
          button { cursor: pointer; border: none; border-radius: 10px; padding: 9px 10px; font-size: 12px; font-weight: 700; }
          .btn-water { background: rgba(56,189,248,0.18); color: #BAE6FD; border: 1px solid rgba(56,189,248,0.35); }
          .btn-cam { background: #4DEBA9; color: #051611; }
        </style>
      `;

      pipWin.document.body.innerHTML = `
        <div class="top">
          <span class="title" id="pp-pip-name">${selectedPet.short_name || selectedPet.name} · 桌面小工具</span>
          <span class="badge" id="pp-pip-fgs">FGS ${fgsBadgeLabel}</span>
        </div>
        <div class="card">
          <div class="row"><span>今日飲水進度 (<strong id="pp-pip-pct">${waterPct}%</strong>)</span><strong id="pp-pip-val">${careLog.water_ml} / ${careLog.water_target_ml} ml</strong></div>
          <div class="track"><div class="fill" id="pp-pip-bar" style="width:${waterPct}%"></div></div>
        </div>
        <div class="actions">
          <button class="btn-water" id="pp-pip-add">+50ml 喝水</button>
          <button class="btn-cam" id="pp-pip-cam">相機快篩</button>
        </div>
      `;

      pipWin.document.getElementById('pp-pip-add')?.addEventListener('click', () => {
        onQuickAddWater(50);
      });
      pipWin.document.getElementById('pp-pip-cam')?.addEventListener('click', () => {
        window.focus();
        onOpenCameraFgs();
        onClose();
      });

      pipWin.addEventListener('pagehide', () => {
        setPipOpen(false);
        pipWindowRef.current = null;
      });
    } catch {
      onToggleInAppWidget(true);
      onNotify?.('已啟用應用程式內懸浮桌面小工具');
      onClose();
    }
  };

  return (
    <BottomSheetDrawer
      open={open}
      onClose={onClose}
      title="桌面 Widgets 與快捷小工具"
      subtitle="即時同步毛孩飲水、FGS 疼痛狀態，一鍵啟動相機＋輔助線"
    >
      <div className="ledger-list">
        {/* Live Interactive Desktop Widget Preview Card */}
        <div className="desktop-widget-card" data-no-swipe="true">
          <div className="desktop-widget-card__head">
            <div className="stitch-pet-identity">
              <img
                src={selectedPet.baseline_image_url}
                alt={selectedPet.name}
                width={38}
                height={38}
                className="desktop-widget-card__avatar"
              />
              <div>
                <div className="desktop-widget-card__title">
                  {selectedPet.short_name || selectedPet.name} · 今日照護桌面卡片
                </div>
                <div className="desktop-widget-card__sub">
                  {selectedPet.breed} ‧ 即時雙向同步預覽
                </div>
              </div>
            </div>
            <span className="status-chip status-chip--green mono-val">
              FGS {fgsBadgeLabel}
            </span>
          </div>

          <div className="desktop-widget-card__meter">
            <div className="stitch-pet-row" style={{ fontSize: '12px' }}>
              <span>今日飲水目標進度</span>
              <strong className="mono-val">
                {animatedWaterMl} / {careLog.water_target_ml} ml
              </strong>
            </div>
            <HydrationMeterBar
              waterMl={careLog.water_ml}
              targetMl={careLog.water_target_ml}
              resetKey={selectedPet.id}
              variant="dark"
              ariaLabel={`桌面小工具飲水進度 ${waterPct}%`}
            />
          </div>

          <div className="split-grid-2">
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => onQuickAddWater(50)}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                <path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z" />
              </svg>
              +50ml 飲水打卡
            </button>
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => {
                onClose();
                onOpenCameraFgs();
              }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
                <circle cx="12" cy="13" r="4" />
              </svg>
              相機＋輔助線快篩
            </button>
          </div>
        </div>

        {/* Pin Always-On-Top Desktop Floating Widget or In-App Mini Widget */}
        <div className="ledger-row">
          <div>
            <strong>釘選懸浮迷你小工具</strong>
            <p className="brand-subtitle">
              桌面 Chrome/Edge 可彈出置頂浮動小視窗，手機可釘選常駐迷你卡片
            </p>
          </div>
          <button
            type="button"
            className="btn btn--primary btn--sm"
            onClick={() => void launchFloatingDesktopWidget()}
          >
            {pipOpen ? '聚焦浮動小窗' : pinnedInAppWidget ? '收合迷你小工具' : '釘選小工具'}
          </button>
        </div>

        {/* OS Platform Widgets & Shortcuts Guide */}
        <div className="stitch-subbox">
          <strong style={{ fontSize: '12.5px' }}>作業系統桌面小工具 &amp; 捷徑支援</strong>
          <p className="brand-subtitle">
            • <strong>Windows 11 / Edge</strong>：已註冊 <code>widgets</code> 動態資訊卡 (<code>Win + W</code>) 與工作列右鍵 4 大捷徑（含直開相機快篩）。
          </p>
          <p className="brand-subtitle">
            • <strong>iOS / Android 主畫面</strong>：安裝 PWA 後，長按桌面圖示即可直接開啟「相機快篩」或「+50ml 喝水」。
          </p>
          {canInstallPwa && onInstallApp && (
            <button
              type="button"
              className="btn btn--sm"
              style={{ marginTop: '6px' }}
              onClick={onInstallApp}
            >
              立即安裝 PWA 至桌面（解鎖工作列捷徑與小工具）
            </button>
          )}
        </div>
      </div>
    </BottomSheetDrawer>
  );
};
