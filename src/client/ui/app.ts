// Game orchestrator: wires the 3D engine, the API and every UI layer together.
import { canRunAsUser, exitExpandedMode } from '@devvit/web/client';
import type { ActiveRun, AttemptSummary, Bubble, FinishResponse, InitResponse, TrapVerdict } from '../../shared/api';
import type { Cell } from '../../shared/maze/types';
import type { TrapType } from '../../shared/rules';
import { createSynth } from '../audio/synth';
import type { CreateEngine, Engine, EngineCallbacks } from '../engine/contract';
import { api, type Api } from '../net/api';
import { h, ico, iconBtn, prefersReducedMotion, refuse } from './dom';
import { heartsEl } from './format';
import { buzz, setFxSink } from './fx';
import { ghostShareText, shareText, trapNumber } from './format';
import { runGhost } from './ghost';
import { createHud } from './hud';
import { showLeaderboard } from './leaderboard';
import { openOverlay, type Overlay } from './overlay';
import { showPause } from './pause';
import { pebbleSvg } from './pebble';
import { showReady } from './ready';
import { showResult, type EscapeFill, type ResultCard } from './result';
import { isFirstVisit, isMuted, markVisited, setMutedPref, takeIntent } from './store';

type Phase = 'loading' | 'ready' | 'run' | 'dying' | 'escaping' | 'result' | 'ghost' | 'lost';

export const startGame = async (root: HTMLElement, createEngine: CreateEngine, net: Api = api): Promise<void> => {
  const engineHost = h('div', { class: 'engine-host' });
  const ui = h('div', { class: 'ui' });
  const stage = h('div', { class: 'stage' }, [engineHost, ui]);
  root.replaceChildren(stage);

  const synth = createSynth(isMuted());
  const unlock = (): void => synth.unlock();
  window.addEventListener('pointerdown', unlock, { capture: true, passive: true });
  window.addEventListener('keydown', unlock, { capture: true });
  const toggleSound = (): boolean => {
    const m = !synth.isMuted();
    synth.setMuted(m);
    setMutedPref(m);
    if (!m) synth.unlock();
    return m;
  };

  // Interface sounds: a soft click on every button press, plus cues UI modules ask for.
  setFxSink((k) => synth.ui(k));
  ui.addEventListener(
    'pointerdown',
    (e) => {
      if (e.target instanceof Element && e.target.closest('button')) synth.ui('tap');
    },
    { capture: true, passive: true }
  );

  // ---------- loading (wordless: Pebble hops, three dots) ----------
  const loading = h('div', { class: 'loading', attrs: { role: 'status', 'aria-label': 'Loading' } }, [
    h('div', { class: 'loading-pebble', svg: pebbleSvg('idle') }),
    h('div', { class: 'loading-shadow' }),
    h('span', { class: 'dots' }, [h('i'), h('i'), h('i')]),
  ]);
  ui.append(loading);

  const fatal = (label: string, icon: 'wifi' | 'cube', retry: (() => void) | null): void => {
    loading.setAttribute('aria-label', label);
    loading.replaceChildren(
      h('div', { class: 'loading-pebble still', svg: pebbleSvg('dazed') }),
      h('div', { class: 'dlg-ico' }, [ico(icon)]),
      ...(retry ? [iconBtn('retry', 'Try again', 'rb xl primary pulse', () => retry())] : [])
    );
  };

  let init: InitResponse;
  try {
    init = await net.init();
  } catch {
    fatal("Couldn't reach the server", 'wifi', () => {
      void startGame(root, createEngine, net);
    });
    return;
  }

  // ---------- state ----------
  let phase: Phase = 'loading';
  let livesUsed = init.livesUsed;
  let bestMs = init.bestMs;
  let titles = init.titles;
  let streak = init.streak;
  let subscribed = init.isSubscribed;
  let attemptId: string | null = null;
  let verdicts: TrapVerdict[] = [];
  let summary: AttemptSummary | null = null;
  let starting = false;
  let overlay: Overlay | null = null;
  let finishRes: FinishResponse | null = null;
  let finishFailed = false;
  let escapeCard: ResultCard | null = null;
  let escapePath: Cell[] = [];
  let pauseOv: Overlay | null = null;
  const livesLeft = (): number => Math.max(0, init.livesTotal - livesUsed);
  const trapNo = (id: number): number => trapNumber(init.maze.traps, id);

  const setOverlay = (o: Overlay | null): void => {
    if (overlay && overlay !== o) void overlay.close();
    overlay = o;
  };

  /**
   * Keyboard / screen-reader focus for a freshly opened layer: `sel` inside it, else the dialog itself
   * (announced by its label; Tab then reaches its buttons). Result cards deliberately take focus on the
   * card, not on "Try again": a late Space press from the run must never spend a life.
   */
  const focusIn = (o: Overlay | null, sel?: string): void => {
    if (!o) return;
    requestAnimationFrame(() => {
      if (!o.el.isConnected) return;
      const target = (sel ? o.panel.querySelector<HTMLElement>(sel) : null) ?? o.panel;
      if (target === o.panel && !target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
      target.focus({ preventScroll: true });
    });
  };

  // ---------- HUD ----------
  let engine: Engine | null = null;
  const eng = (): Engine => {
    if (!engine) throw new Error('engine not ready');
    return engine;
  };
  const hud = createHud({
    onMode: (m) => eng().setMoveMode(m),
    onPause: () => openPause(),
    onGesture: () => synth.unlock(),
    onToggleSound: () => toggleSound(),
    muted: synth.isMuted(),
  });
  hud.setVisible(false);
  hud.setLives(livesLeft(), init.livesTotal);
  ui.prepend(hud.el);

  /** Speech bubbles in the 3D view stay below the HUD's top bar (and the gesture hint). */
  const pushInset = (): void => {
    engine?.setTopInset?.(hud.topInset());
  };

  // ---------- engine ----------
  // Trap verdict requested early (see prefetchTrap); used once, by the matching resolveTrap.
  let early: { attempt: string; trapId: number; action: string; req: ReturnType<typeof net.trap> } | null = null;
  const callbacks: EngineCallbacks = {
    prefetchTrap: (trapId, action) => {
      const id = attemptId;
      if (!id) return;
      const req = net.trap(id, { trapId, action });
      req.catch(() => undefined); // a failed head start falls back to a normal request
      early = { attempt: id, trapId, action, req };
    },
    resolveTrap: async (trapId, action) => {
      const id = attemptId;
      if (!id) throw new Error('No attempt');
      const pre = early && early.attempt === id && early.trapId === trapId && early.action === action ? early.req : null;
      early = null;
      try {
        const r = pre ? await pre.catch(() => net.trap(id, { trapId, action })) : await net.trap(id, { trapId, action });
        const v = r.verdict;
        if (v) {
          // re-crossing a trap (walking back, or a resumed run) answers with the same verdict again
          verdicts = verdicts.filter((x) => x.trapId !== v.trapId);
          verdicts.push(v);
          setTimeout(() => eng().showVerdict(v), 0);
        }
        if (r.summary) {
          summary = r.summary;
          livesUsed = r.summary.livesUsed;
          titles = r.summary.titles;
          streak = r.summary.streak;
        }
        if (!r.survived) {
          phase = 'dying';
          hud.stopTimer();
          hud.showHint(null);
          hud.hit();
          eng().setInputEnabled(false);
        }
        return { survived: r.survived, trueType: r.trueType };
      } catch (e) {
        connectionLost();
        throw e;
      }
    },
    onDeathDone: (trapId, trueType) => showDeath(trapId, trueType),
    onEscape: (path) => {
      if (phase !== 'run') return;
      phase = 'escaping';
      hud.stopTimer();
      hud.showHint(null);
      eng().setInputEnabled(false);
      finishRes = null;
      finishFailed = false;
      escapeCard = null;
      escapePath = path;
      void runFinish();
    },
    onEscapeCelebrationDone: () => {
      if (phase !== 'escaping') return;
      phase = 'result';
      hud.setVisible(false);
      synth.duck(true);
      if (finishFailed) showFinishError();
      else showEscapeCard();
    },
    onMoveModeChange: (mode, holding) => hud.setMode(mode, holding),
    onHint: (k) => {
      if (phase !== 'run') return;
      hud.showHint(k);
      pushInset();
      setTimeout(pushInset, 320);
    },
    onFirstMove: () => hud.startTimer(),
    onSfx: (s, i) => synth.play(s, i),
    onPauseRequest: () => {
      if (pauseOv) resume();
      else openPause();
    },
  };

  const E = ((): Engine | null => {
    try {
      const made = createEngine(engineHost, callbacks);
      made.load(init.maze);
      made.setReducedMotion(prefersReducedMotion());
      made.setInputEnabled(false);
      return made;
    } catch (e) {
      console.error(e);
      return null;
    }
  })();
  if (!E) {
    fatal("Your device couldn't start the 3D maze", 'cube', null);
    return;
  }
  engine = E;

  try {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    mq.addEventListener('change', () => E.setReducedMotion(mq.matches));
  } catch {
    /* ignore */
  }
  window.addEventListener('resize', () => {
    E.resize();
    pushInset();
  });

  // Keep Pebble hopping until the maze has actually been drawn (never reveal an empty canvas).
  await Promise.race([E.whenReady?.() ?? Promise.resolve(), new Promise((r) => setTimeout(r, 6000))]);
  loading.classList.add('leaving');
  setTimeout(() => loading.remove(), 350);

  // ---------- flows ----------
  const refresh = async (): Promise<void> => {
    try {
      const fresh = await net.init();
      init = fresh;
      livesUsed = fresh.livesUsed;
      bestMs = fresh.bestMs;
      titles = fresh.titles;
      streak = fresh.streak;
      subscribed = fresh.isSubscribed;
    } catch {
      /* keep local state */
    }
  };

  const openLeaderboard = (): void => {
    showLeaderboard(ui, () => net.leaderboard(), init.username, () => undefined);
  };

  const showReadyCard = (): void => {
    phase = 'ready';
    hud.setVisible(false);
    E.setInputEnabled(false);
    E.setSpirit?.(livesLeft() === 0);
    setOverlay(
      showReady(ui, { ...init, livesUsed, bestMs }, {
        onStart: (e) => void startRun(e),
        onGhost: () => void startGhost(),
        onLeaderboard: openLeaderboard,
        onToggleSound: toggleSound,
        muted: synth.isMuted(),
      })
    );
    focusIn(overlay, '.cta');
  };

  const startRun = async (e: MouseEvent): Promise<void> => {
    if (starting) return;
    starting = true;
    synth.unlock();
    const b = e.currentTarget instanceof HTMLButtonElement ? e.currentTarget : null;
    if (b) b.disabled = true;
    try {
      // The server clock starts when the request lands, so the HUD clock starts when it is sent: the
      // finish request then lands just as late, and the two latencies cancel (result time = HUD time).
      const sentAt = performance.now();
      const res = await net.startAttempt();
      livesUsed = res.livesUsed;
      beginRun(res.attemptId, res.bubbles, sentAt, livesLeft());
    } catch {
      // wordless failure: the button shakes and comes back
      synth.ui('deny');
      if (b) {
        b.disabled = false;
        refuse(b);
      }
    } finally {
      starting = false;
    }
  };

  /** Enter the run phase for an attempt the server has open (fresh, or resumed after a reload). */
  const beginRun = (id: string, bubbles: Bubble[], clockSince: number, popHeart: number): void => {
    attemptId = id;
    verdicts = [];
    summary = null;
    setOverlay(null);
    phase = 'run';
    hud.resetTimer();
    hud.setMode('stop', false);
    hud.setLives(livesLeft(), init.livesTotal, popHeart);
    hud.setMuted(synth.isMuted());
    hud.setVisible(true);
    pushInset();
    hud.startTimer(clockSince);
    E.startRun(bubbles);
    E.setInputEnabled(true);
    synth.setAmbient(true);
    synth.duck(false);
    if (isFirstVisit()) {
      hud.pulseControls();
      markVisited();
    }
  };

  /** The page was reloaded (or reopened) mid-run: carry on from the entrance; the clock never stopped. */
  const resumeRun = (a: ActiveRun): void => {
    beginRun(a.attemptId, a.bubbles, performance.now() - a.elapsedMs, -1);
  };

  const resultCommon = {
    onRetry: (e: MouseEvent) => void startRun(e),
    onGhost: () => void startGhost(),
    onLeaderboard: openLeaderboard,
    onSubscribe: async (): Promise<boolean> => {
      try {
        await net.subscribe();
        subscribed = true;
        return true;
      } catch {
        synth.ui('deny');
        return false;
      }
    },
  };

  const share = async (e: MouseEvent, text: string): Promise<boolean> => {
    try {
      const ok = await canRunAsUser(e);
      if (!ok) {
        synth.ui('deny');
        return false;
      }
      await net.share({ text });
      return true;
    } catch {
      synth.ui('deny');
      return false;
    }
  };

  const showDeath = (trapId: number, trueType: TrapType): void => {
    if (phase === 'lost') return;
    phase = 'result';
    hud.setVisible(false);
    synth.duck(true);
    buzz(20);
    const vs = summary?.verdicts ?? verdicts;
    const no = trapNo(trapId);
    setOverlay(
      showResult(
        ui,
        {
          escaped: false,
          ms: null,
          rank: null,
          newBest: false,
          bestMs,
          livesUsed,
          livesTotal: init.livesTotal,
          verdicts: vs,
          titles,
          streak,
          death: { trapId, trueType, trapNo: no },
          subredditName: init.subredditName,
          isSubscribed: subscribed,
          trapNo,
        },
        {
          ...resultCommon,
          onShare: (e) =>
            share(e, shareText({ dateLabel: init.dateLabel, escaped: false, ms: null, livesLeft: livesLeft(), verdicts: vs, trapNo: no })),
        }
      )
    );
    focusIn(overlay);
  };

  const toFill = (r: FinishResponse): EscapeFill => ({
    ms: r.ms,
    rank: r.rank,
    newBest: r.newBest,
    bestMs: r.bestMs,
    verdicts: r.verdicts,
    titles: r.titles,
    streak: r.streak,
  });

  /** POST finish while the engine plays its escape celebration. */
  const runFinish = async (): Promise<void> => {
    const id = attemptId;
    if (!id) return;
    try {
      const r = await net.finish(id, { path: escapePath });
      finishRes = r;
      livesUsed = r.livesUsed;
      bestMs = r.bestMs;
      titles = r.titles;
      streak = r.streak;
      if (escapeCard) escapeCard.fill(toFill(r));
      else if (phase === 'result') showEscapeCard();
    } catch {
      finishFailed = true;
      if (phase === 'result') {
        if (escapeCard) {
          void escapeCard.close();
          escapeCard = null;
        }
        showFinishError();
      }
    }
  };

  const showEscapeCard = (): void => {
    const r = finishRes;
    escapeCard = showResult(
      ui,
      {
        escaped: true,
        ms: r ? r.ms : null,
        rank: r ? r.rank : null,
        newBest: r ? r.newBest : false,
        bestMs: r ? r.bestMs : bestMs,
        livesUsed,
        livesTotal: init.livesTotal,
        verdicts: r ? r.verdicts : verdicts,
        titles: r ? r.titles : titles,
        streak: r ? r.streak : streak,
        death: null,
        subredditName: init.subredditName,
        isSubscribed: subscribed,
        trapNo,
      },
      {
        ...resultCommon,
        onShare: (e) =>
          share(
            e,
            shareText({
              dateLabel: init.dateLabel,
              escaped: true,
              ms: finishRes ? finishRes.ms : null,
              livesLeft: livesLeft(),
              verdicts: finishRes ? finishRes.verdicts : verdicts,
              trapNo: null,
            })
          ),
      }
    );
    setOverlay(escapeCard);
    focusIn(escapeCard);
  };

  /** Wordless network dialog: dazed Pebble, a struck-out signal, optional extra row, one round button. */
  const netDialog = (label: string, extra: HTMLElement | null, icon: 'retry' | 'check', act: () => void): Overlay => {
    const ov = openOverlay(
      ui,
      'dialog',
      'lost',
      [
        h('div', { class: 'dlg-pebble', svg: pebbleSvg('dazed') }),
        h('div', { class: 'dlg-ico' }, [ico('wifi')]),
        extra,
        iconBtn(icon, icon === 'retry' ? 'Retry' : 'Back to the entrance', 'rb xl primary pulse', () => {
          void ov.close();
          overlay = null;
          act();
        }),
      ],
      undefined,
      label
    );
    synth.ui('deny');
    focusIn(ov, 'button');
    return ov;
  };

  const showFinishError = (): void => {
    setOverlay(
      netDialog("You escaped, but we couldn't record your time", h('div', { class: 'dlg-row' }, [ico('flag'), ico('clock')]), 'retry', () => {
        finishFailed = false;
        void runFinish();
      })
    );
  };

  const connectionLost = (): void => {
    if (phase === 'lost') return;
    phase = 'lost';
    E.setInputEnabled(false);
    hud.stopTimer();
    hud.setVisible(false);
    const id = attemptId;
    attemptId = null;
    // Dialog opens at once; the hearts row fills in when the server says whether the life came back.
    const row = h('div', { class: 'dlg-row lives' }, [h('span', { class: 'dots' }, [h('i'), h('i'), h('i')])]);
    const settle = (refunded: boolean): void => {
      const left = livesLeft();
      row.classList.toggle('refunded', refunded);
      row.replaceChildren(heartsEl(left, init.livesTotal, refunded ? left - 1 : -1));
      if (refunded) synth.ui('pop');
    };
    setOverlay(
      netDialog('Lost connection', row, 'check', () => {
        void refresh().then(showReadyCard);
      })
    );
    if (!id) {
      settle(false);
      return;
    }
    // The server decides (AbortResponse.refunded) — no guessing.
    net
      .abort(id)
      .then((r) => {
        livesUsed = r.livesUsed;
        settle(r.refunded);
      })
      .catch(() => settle(false));
  };

  const openPause = (): void => {
    if (phase !== 'run' || pauseOv) return;
    E.setPaused(true);
    synth.duck(true);
    pauseOv = showPause(ui, {
      onResume: () => resume(),
      onToggleSound: toggleSound,
      muted: synth.isMuted(),
      onExit: (e) => {
        try {
          exitExpandedMode(e);
        } catch {
          resume();
        }
      },
    });
    focusIn(pauseOv, '.resume');
  };
  const resume = (): void => {
    if (!pauseOv) return;
    void pauseOv.close();
    pauseOv = null;
    hud.setMuted(synth.isMuted());
    E.setPaused(false);
    synth.duck(false);
  };

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && phase === 'run') openPause();
  });

  const startGhost = async (): Promise<void> => {
    if (phase === 'ghost') return;
    phase = 'ghost';
    setOverlay(null);
    hud.setVisible(false);
    E.setInputEnabled(false);
    synth.unlock();
    synth.setAmbient(true);
    synth.duck(false);
    await runGhost({
      host: ui,
      engine: E,
      load: () => net.ghostMaze(),
      comment: async (trapId, claim) => {
        await net.ghostComment({ trapId, claim });
      },
      onShare: (e, n) => share(e, ghostShareText(init.dateLabel, n)),
      onSfx: (s) => synth.play(s),
      onDone: () => {
        void refresh().then(showReadyCard);
      },
    });
  };

  // ---------- go ----------
  const intent = takeIntent();
  if (init.active) resumeRun(init.active);
  else if (init.canGhost && intent === 'ghost') void startGhost();
  else showReadyCard();
};
