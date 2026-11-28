import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import esbuild from 'esbuild';

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const webDir = path.resolve(__dirname, '..');
const repoRoot = path.resolve(webDir, '..', '..', '..');

async function loadTsModule(entryRelPath) {
  const res = esbuild.buildSync({
    entryPoints: [path.join(webDir, entryRelPath)],
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
    logLevel: 'silent'
  });
  const code = res.outputFiles[0].text;
  const modUrl = `data:text/javascript;base64,${Buffer.from(code, 'utf8').toString('base64')}`;
  return import(modUrl);
}

async function runTests() {
  console.log('=== pola-ui/web tests ===');

  // 1. i18n dictionary completeness & EN <-> ZH-CN parity
  console.log('1. Checking i18n key parity, placeholder interpolation & formatting...');
  const stringsMod = await loadTsModule('src/i18n/strings.ts');
  const stringsSrc = fs.readFileSync(path.join(webDir, 'src/i18n/strings.ts'), 'utf8');

  const extractKeys = (blockName) => {
    const start = stringsSrc.indexOf(`const ${blockName}`);
    const end = stringsSrc.indexOf('};', start);
    assert.ok(start >= 0 && end > start, `Missing ${blockName} block`);
    const body = stringsSrc.slice(start, end);
    const map = new Map();
    const re = /'([^']+)':\s*'((?:\\'|[^'])*)'/g;
    let m;
    while ((m = re.exec(body)) !== null) {
      map.set(m[1], m[2]);
    }
    return map;
  };

  const enMap = extractKeys('EN');
  const zhMap = extractKeys('ZH_CN');
  assert.ok(enMap.size >= 110, `Expected >=110 EN keys, got ${enMap.size}`);

  for (const [k, enVal] of enMap) {
    assert.ok(zhMap.has(k), `ZH_CN missing key: ${k}`);
    const zhVal = zhMap.get(k);
    assert.ok(zhVal.trim().length > 0, `ZH_CN empty translation for: ${k}`);
    const phEn = [...enVal.matchAll(/\{\d+\}/g)].map((x) => x[0]).sort();
    const phZh = [...zhVal.matchAll(/\{\d+\}/g)].map((x) => x[0]).sort();
    assert.deepEqual(phZh, phEn, `Placeholder mismatch for key "${k}": EN=${phEn} ZH=${phZh}`);
  }
  for (const k of zhMap.keys()) {
    assert.ok(enMap.has(k), `Extra ZH_CN key absent in EN: ${k}`);
  }

  // Verify parity with essential keys from original Verdant core/i18n.js
  const requiredKeys = [
    'source.local', 'source.navidrome', 'nav.all_songs', 'nav.albums', 'nav.artists', 'nav.loved', 'nav.random',
    'menu.add_files', 'menu.add_folder', 'menu.sync_nv', 'menu.trk_play', 'menu.trk_shuf', 'menu.trk_play_next',
    'menu.trk_queue', 'menu.trk_open_folder', 'menu.trk_properties', 'menu.trk_remove',
    'dlg.dup_one', 'dlg.dup_many', 'dlg.rg_title', 'dlg.rg_need', 'btn.normalize', 'btn.scan_normalize',
    'btn.star_album', 'btn.follow_artist', 'fs.bars', 'fs.radial', 'fs.toggle_lyrics', 'fs.toggle_viz'
  ];
  for (const rk of requiredKeys) {
    assert.ok(enMap.has(rk) && zhMap.has(rk), `Missing required parity key: ${rk}`);
  }

  assert.equal(stringsMod.t('zh-CN', 'setup.imported_ok', 3), '已导入 3 个服务器配置。');
  assert.equal(stringsMod.fmtTime(125), '2:05');
  assert.equal(stringsMod.fmtDur(3725), '1 hr 2 min');

  // 2. PlaybackClock accuracy & monotonic bounds
  console.log('2. Testing PlaybackClock convergence and clamping...');
  const { PlaybackClock } = await loadTsModule('src/bridge/playbackClock.ts');
  const clock = new PlaybackClock();
  clock.sync(10, 200, true, true, 1000);
  assert.equal(clock.at(1000), 10000);
  assert.equal(clock.at(2500), 11500);
  // Pauses cleanly without advancing
  clock.sync(11.5, 200, false, false, 2500);
  assert.equal(clock.at(5000), 11500);
  // Clamps to duration
  clock.sync(199, 200, true, true, 5000);
  assert.equal(clock.at(10000), 200000);
  // Rejects NaN safely
  clock.sync(Number.NaN, -5, false, true, 10000);
  assert.equal(clock.at(12000), 0);

  // 3. AMLL bilingual & timestamp lyric adapter
  console.log('3. Testing AMLL toAmllLines adapter...');
  const { toAmllLines } = await loadTsModule('src/bridge/lyricsAdapter.ts');
  assert.deepEqual(toAmllLines({ synced: false, lines: [{ text: 'Plain' }] }, 180), []);
  const lines = toAmllLines(
    {
      synced: true,
      lines: [
        { t: 1.5, text: '• • •' },
        { t: 2.0, text: 'Hello world\n你好世界' },
        { t: 2.0, text: 'Hello world', translatedLyric: '你好世界', romanLyric: 'ni hao' },
        { t: 6.5, text: 'Second line' }
      ]
    },
    120
  );
  assert.equal(lines.length, 2);
  assert.equal(lines[0].startTime, 2000);
  assert.equal(lines[0].endTime, 6500);
  assert.equal(lines[0].words[0].word, 'Hello world');
  assert.equal(lines[0].translatedLyric, '你好世界');
  assert.equal(lines[0].romanLyric, 'ni hao');
  assert.equal(lines[1].startTime, 6500);
  assert.equal(lines[1].endTime, 120000);

  // 4. Web UI capability gating & bundle integrity
  console.log('4. Verifying Web UI Navidrome parity & TrackTable virtualization...');
  const mainShellSrc = fs.readFileSync(path.join(webDir, 'src/components/MainShell.tsx'), 'utf8');
  assert.ok(!mainShellSrc.includes("if (route.kind === 'albums') {\n    if (isNavidrome)"), 'Albums must support Navidrome');
  assert.ok(!mainShellSrc.includes("if (route.kind === 'artists') {\n    if (isNavidrome)"), 'Artists must support Navidrome');
  assert.ok(!mainShellSrc.includes("if (route.kind === 'loved') {\n    if (isNavidrome)"), 'Loved must support Navidrome');
  assert.ok(!mainShellSrc.includes("if (route.kind === 'random') {\n    if (isNavidrome)"), 'Random must support Navidrome');
  assert.ok(mainShellSrc.includes("if (route.kind === 'all_songs') {\n    if (isNavidrome)"), 'AllSongs stays gated cleanly');

  const trackTableSrc = fs.readFileSync(path.join(webDir, 'src/components/TrackTable.tsx'), 'utf8');
  assert.ok(trackTableSrc.includes('rows.length > 80'), 'Virtual windowing must activate at >80 rows');
  assert.ok(trackTableSrc.includes('window.requestAnimationFrame(updateRange)'), 'TrackTable scroll handler must throttle with requestAnimationFrame');

  // 5. Fullscreen overlay 1:1 fidelity with fullscreen-web
  console.log('5. Verifying FullscreenOverlay 1:1 layout/controls fidelity...');
  const fsSrc = fs.readFileSync(path.join(webDir, 'src/fullscreen/FullscreenOverlay.tsx'), 'utf8');
  for (const needle of ['fs-bg-fallback', 'fs-top-actions', 'fs-slider-track', 'fs-ctrl-row', "act: 'shuffle'", "act: 'repeat'", 'data-compact', 'setAlignPosition(0.44)']) {
    assert.ok(fsSrc.includes(needle), `FullscreenOverlay missing 1:1 feature: ${needle}`);
  }

  // 6. Navidrome All Songs capability gating & active source persistence
  console.log('6. Verifying Navidrome All Songs gating & activeSource persistence...');
  const sidebarSrc = fs.readFileSync(path.join(webDir, 'src/components/Sidebar.tsx'), 'utf8');
  assert.ok(sidebarSrc.includes('hasAllSongs') && sidebarSrc.includes('{hasAllSongs && ('), 'Sidebar must hide All Songs when unsupported');
  const mainTsxSrc = fs.readFileSync(path.join(webDir, 'src/main.tsx'), 'utf8');
  assert.ok(mainTsxSrc.includes('allowAllSongs'), 'main.tsx must leave all_songs when switching to Navidrome');
  const cppSrc = fs.readFileSync(path.join(webDir, '..', 'polaplayer_ui.cpp'), 'utf8');
  assert.ok(
    cppSrc.includes('activeSourceRemoteSetting') &&
      cppSrc.includes('remoteView_ = remoteEnabled.get() && activeSourceRemoteSetting.get()'),
    'polaplayer_ui.cpp must persist and restore activeSource across restarts'
  );

  // 7. CSS token integrity & range track validity
  console.log('7. Verifying CSS token integrity & WebView2 range track rules...');
  const cssSrc = fs.readFileSync(path.join(webDir, 'src/styles/app.css'), 'utf8');
  assert.ok(!cssSrc.includes('--col-accent'), 'Undefined --col-accent must not exist in app.css');
  assert.ok(!cssSrc.includes('--range-progress: progress('), 'Bare unitless progress() breaks linear-gradient stops');
  assert.ok(cssSrc.includes('.sort-dir-btn'), 'sort-dir-btn must be styled in app.css');
  assert.ok(
    cssSrc.includes('--shelf-card-w:') &&
      cssSrc.includes('min-inline-size: var(--shelf-card-w);') &&
      cssSrc.includes('max-inline-size: var(--shelf-card-w);'),
    'shelf-card-wrap must clamp card width equally using --shelf-card-w'
  );
  assert.ok(cppSrc.includes('__verdant_shuffle__'), 'Hidden Verdant utility playlists must be omitted');
  assert.ok(cppSrc.includes('sentTrackKey_ != trackKey_'), 'New track must always emit track + lyrics via sentTrackKey_');

  // 8. QA fixes: stale playlist switch, load-more dedup, narrow submenu clamping, inert focus, empty queue repeat
  console.log('8. Verifying playlist switch, load-more lock, submenu clamp, inert focus & empty queue repeat...');
  assert.ok(mainShellSrc.includes('const activeDetail = detail && detail.id === route.id ? detail : null;'), 'Playlist view must discard stale detail from previous playlist');
  assert.ok(mainShellSrc.includes('plLoadMoreRef.current') && mainShellSrc.includes('prev.rows.length === expectedOffset'), 'Playlist load-more must lock in-flight requests and check expectedOffset');
  assert.ok(mainShellSrc.includes('albumsLoadMoreRef.current') && mainShellSrc.includes('allSongsLoadMoreRef.current'), 'Albums and AllSongs load-more must lock synchronously');
  const modalsSrc = fs.readFileSync(path.join(webDir, 'src/components/Modals.tsx'), 'utf8');
  assert.ok(modalsSrc.includes('computeSubPos') && modalsSrc.includes('Math.max(8, Math.min(subLeft'), 'ContextPopupMenu must clamp submenu within viewport');
  const rightPaneSrc = fs.readFileSync(path.join(webDir, 'src/components/RightPane.tsx'), 'utf8');
  assert.ok(sidebarSrc.includes('el.inert = isHiddenDrawer'), 'Closed Sidebar drawer must be inert');
  assert.ok(rightPaneSrc.includes('el.inert = isHiddenDrawer'), 'Closed RightPane drawer must be inert');
  assert.ok(mainTsxSrc.includes('el.inert = winState.fullscreen'), 'Main shell behind fullscreen must be inert');
  assert.ok(!fsSrc.includes('tabIndex={-1}') && fsSrc.includes('onSeekKeyDown') && fsSrc.includes('onVolKeyDown'), 'Fullscreen seek & volume sliders must be Tab-focusable with keyboard controls');
  assert.ok(rightPaneSrc.includes('const showRepeatingTrack = hasTrack && queue.repeatingTrack;'), 'Native RightPane must not show repeating track when nothing is playing');
  const oldQueueSrc = fs.readFileSync(path.join(repoRoot, 'views/queue.js'), 'utf8');
  assert.ok(oldQueueSrc.includes('if(pbRepeat === 2 && hasActiveNP)'), 'Old theme queue must not show repeating_song when nothing is playing');
  assert.ok(!mainShellSrc.includes('{meta?.name || route.id}'), 'Artist hero must never render raw Navidrome ID');
  assert.ok(cppSrc.includes('Action::ArtistTopSongs'), 'ArtistDetail must decouple slow getTopSongs into background ArtistTopSongs');

  // 9. Native fullscreen default cover & AMLL background fallback
  console.log('9. Verifying native fullscreen default cover & AMLL fallback...');
  const defaultCoverMod = await loadTsModule('src/fullscreen/defaultCover.ts');
  const defUrl1 = defaultCoverMod.getDefaultCoverUrl();
  const defUrl2 = defaultCoverMod.getDefaultCoverUrl();
  assert.equal(defUrl1, defUrl2, 'getDefaultCoverUrl must memoize its generated data URL');
  assert.ok(defUrl1.startsWith('data:image/'), `Expected data:image/ URL, got ${defUrl1.slice(0, 40)}`);
  assert.ok(defUrl1.includes('1ed760') || defUrl1.includes('2ce68a'), 'Default cover must include PolaPlayer emerald aurora palette');
  assert.ok(fsSrc.includes('getDefaultCoverUrl'), 'FullscreenOverlay must use getDefaultCoverUrl');
  assert.ok(!fsSrc.includes("const src = track.coverUrl || '';"), 'FullscreenOverlay must not pass empty string to AMLL setAlbum');
  assert.ok(fsSrc.includes('effectiveCoverUrl'), 'FullscreenOverlay must route cover/background/visualizer through effectiveCoverUrl');
  assert.ok(fsSrc.includes('coverUrl={effectiveCoverUrl}'), 'FullscreenOverlay must pass effectiveCoverUrl into VisualizerCanvas');
  const vizSrc = fs.readFileSync(path.join(webDir, 'src/fullscreen/VisualizerCanvas.tsx'), 'utf8');
  assert.ok(vizSrc.includes('getDefaultCoverUrl'), 'VisualizerCanvas must fall back to getDefaultCoverUrl');

  // 10. Fluid proportional pane sizing & container-query adaptation
  console.log('10. Verifying fluid pane proportions & container-query layout...');
  assert.ok(cssSrc.includes('flex: 0 0 clamp(188px, 16.5vw, 310px);'), 'Sidebar must scale fluidly with viewport width');
  assert.ok(cssSrc.includes('flex: 0 0 clamp(276px, 24.5vw, 480px);'), 'Right pane must scale fluidly without abrupt step jumps');
  assert.ok(!cssSrc.includes('@media (max-width: 1340px)'), 'Abrupt 1340px right-pane step jump must be removed');
  assert.ok(
    cssSrc.includes('container: sidebar / inline-size;') &&
      cssSrc.includes('container: main-pane / inline-size;') &&
      cssSrc.includes('container: right-pane / inline-size;'),
    'All three panes must define named inline-size containers'
  );
  assert.ok(
    cssSrc.includes('@container main-pane (inline-size >= 980px)') &&
      cssSrc.includes('@container main-pane (inline-size < 760px)') &&
      cssSrc.includes('@container main-pane (inline-size < 560px)') &&
      cssSrc.includes('@container main-pane (inline-size < 460px)'),
    'Main pane internals must adapt via main-pane container queries'
  );
  assert.ok(mainShellSrc.includes('size="var(--hero-cover-size)"'), 'Detail hero covers must bind to fluid --hero-cover-size');
  assert.ok(
    cssSrc.includes('minmax(240px, min(42vw, 680px))') &&
      cssSrc.includes('--player-bar-h: clamp(74px, 10.5dvh, 96px);'),
    'Player bar must use fluid height and bounded center column width'
  );
  assert.ok(
    mainTsxSrc.includes('if (!isNavDrawer && navDrawerOpen) setNavDrawerOpen(false)') &&
      mainTsxSrc.includes('if (!isRightDrawer && rightDrawerOpen) setRightDrawerOpen(false)'),
    'Drawer open states must reset automatically when resizing back to docked width'
  );

  // 11. UI/UX & Accessibility compliance (P0 + P1 + P2)
  console.log('11. Verifying WCAG AA contrast, keyboard a11y, reduced-motion, forms, micro-type & i18n...');
  const parseThemeTokens = (theme) => {
    const marker = `html[data-theme='${theme}'] {`;
    const start = cssSrc.indexOf(marker);
    const end = cssSrc.indexOf('}', start);
    assert.ok(start >= 0 && end > start, `Missing theme block: ${theme}`);
    const tokens = {};
    for (const m of cssSrc.slice(start, end).matchAll(/(--col-[a-zA-Z0-9-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) {
      tokens[m[1]] = m[2];
    }
    return tokens;
  };
  const relLum = (hex) => {
    const rgb = [0, 2, 4].map((o) => parseInt(hex.slice(1 + o, 3 + o), 16) / 255);
    const lin = rgb.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
  };
  const contrastRatio = (fg, bg) => {
    const l1 = relLum(fg);
    const l2 = relLum(bg);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };

  const darkT = parseThemeTokens('dark');
  const lightT = parseThemeTokens('light');
  assert.ok(contrastRatio(darkT['--col-text3'], darkT['--col-base']) >= 4.5, 'Dark --col-text3 on base must meet WCAG AA');
  assert.ok(contrastRatio(darkT['--col-text3'], darkT['--col-elev']) >= 4.5, 'Dark --col-text3 on elev must meet WCAG AA');
  assert.ok(contrastRatio(darkT['--col-danger'], darkT['--col-modal']) >= 4.5, 'Dark --col-danger on modal must meet WCAG AA');
  assert.ok(contrastRatio('#ffffff', darkT['--col-danger-bg']) >= 4.5, 'Dark danger button text must meet WCAG AA');
  assert.ok(contrastRatio(lightT['--col-text3'], lightT['--col-base']) >= 4.5, 'Light --col-text3 on base must meet WCAG AA');
  assert.ok(contrastRatio(lightT['--col-text3'], lightT['--col-elev']) >= 4.5, 'Light --col-text3 on elev must meet WCAG AA');
  assert.ok(contrastRatio(lightT['--col-green-text'], lightT['--col-base']) >= 4.5, 'Light --col-green-text on base must meet WCAG AA');
  assert.ok(contrastRatio(lightT['--col-green-text'], lightT['--col-elev']) >= 4.5, 'Light --col-green-text on elev must meet WCAG AA');
  assert.ok(contrastRatio(lightT['--col-green-text'], lightT['--col-btn']) >= 4.5, 'Light --col-green-text on btn must meet WCAG AA');
  assert.ok(contrastRatio(lightT['--col-green-text'], lightT['--col-cardHov']) >= 4.5, 'Light --col-green-text on cardHov must meet WCAG AA');
  assert.ok(contrastRatio('#ffffff', lightT['--col-danger-bg']) >= 4.5, 'Light danger button text must meet WCAG AA');

  // Verify no sub-12px font sizes in app.css
  const tinyFonts = [...cssSrc.matchAll(/font-size:\s*([0-9.]+)px/g)].filter((m) => parseFloat(m[1]) < 12);
  assert.equal(tinyFonts.length, 0, `Found font-size < 12px in app.css: ${tinyFonts.map((m) => m[0]).join(', ')}`);

  // Verify keyboard focus & hover-reveal parity, reduced-motion, press feedback, skeletons
  for (const needle of [
    'select:focus-visible',
    '.pl-row:focus-within .pl-row-more',
    '.pl-grid-card:focus-within .pl-grid-play',
    '.media-card:focus-within .media-card-play',
    '.trk-row:focus-within .trk-q-btn',
    '.trk-row:focus-within .trk-heart-btn',
    '.trk-row:focus-within .trk-more-btn',
    '.q-row:focus-within .q-row-rm',
    '.icon-btn.spinning svg',
    '.primary-btn:active:not(:disabled)',
    '.skeleton-list'
  ]) {
    assert.ok(cssSrc.includes(needle), `app.css missing required a11y/UX rule: ${needle}`);
  }

  // Verify modals keyboard menu nav, password toggle, validation, and disabled states
  for (const needle of [
    'handleMainKeyDown',
    'handleSubKeyDown',
    "ev.key === 'ArrowRight'",
    "ev.key === 'ArrowLeft'",
    'openerRef.current',
    'password-toggle-btn',
    'autoComplete="current-password"',
    "t(lang, 'err.pl_name_required')",
    "disabled={navConnection.status === 'testing'}",
    'const [deleting, setDeleting] = useState(false);'
  ]) {
    assert.ok(modalsSrc.includes(needle), `Modals.tsx missing required UX/a11y feature: ${needle}`);
  }

  // Verify persistent error toast, reduced-motion scroll, Artists load-more lock & skeletons
  assert.ok(mainTsxSrc.includes("if (kind !== 'error')") && mainTsxSrc.includes("role={toast.kind === 'error' ? 'alert' : 'status'}"), 'Error toast must persist with role="alert"');
  assert.ok(rightPaneSrc.includes("prefers-reduced-motion: reduce"), 'RightPane lyrics scroll must honor prefers-reduced-motion');
  assert.ok(mainShellSrc.includes('artistsLoadMoreRef.current') && !mainShellSrc.includes('Load more ({items.length}'), 'Artists load-more must lock synchronously and use i18n');
  assert.ok(mainShellSrc.includes('TrackListSkeleton') && mainShellSrc.includes('CardGridSkeleton'), 'MainShell must render skeleton loaders');

  // Verify zero hardcoded English aria-label="..." attributes across all TSX files
  const walkTsx = (dir) => {
    const out = [];
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) out.push(...walkTsx(full));
      else if (ent.name.endsWith('.tsx')) out.push(full);
    }
    return out;
  };
  const hardcodedAria = [];
  for (const file of walkTsx(path.join(webDir, 'src'))) {
    const src = fs.readFileSync(file, 'utf8');
    for (const m of src.matchAll(/aria-label="([^"]+)"/g)) {
      hardcodedAria.push(`${path.basename(file)}:${m[0]}`);
    }
  }
  assert.deepEqual(hardcodedAria, [], `Found hardcoded English aria-label attributes: ${hardcodedAria.join(', ')}`);

  // 12. Scrollbar behavior, WCAG 1.4.11 contrast, containment, Option B shelf & scroll resets
  console.log('12. Verifying scrollbar contrast, containment, shelf arrows, menu scroll-close & lyrics drag pause...');
  const blendRgb = (fg, alpha, bg) => fg.map((v, i) => v * alpha + bg[i] * (1 - alpha));
  const lumRgb = (rgb) => {
    const lin = rgb.map((c) => {
      const s = c / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
  };
  const crRgb = (a, b) => {
    const l1 = lumRgb(a);
    const l2 = lumRgb(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };
  const parseRgba = (theme, prop) => {
    const marker = `html[data-theme='${theme}'] {`;
    const start = cssSrc.indexOf(marker);
    const end = cssSrc.indexOf('}', start);
    const m = cssSrc.slice(start, end).match(new RegExp(`${prop}:\\s*rgba\\((\\d+),\\s*(\\d+),\\s*(\\d+),\\s*([0-9.]+)\\)`));
    assert.ok(m, `Missing ${prop} rgba() in ${theme}`);
    return { rgb: [Number(m[1]), Number(m[2]), Number(m[3])], a: Number(m[4]) };
  };
  const hexToRgb = (hex) => [0, 2, 4].map((o) => parseInt(hex.slice(1 + o, 3 + o), 16));
  const darkSb = parseRgba('dark', '--scrollbar-thumb');
  const lightSb = parseRgba('light', '--scrollbar-thumb');
  assert.ok(crRgb(blendRgb(darkSb.rgb, darkSb.a, hexToRgb(darkT['--col-base'])), hexToRgb(darkT['--col-base'])) >= 3.0, 'Dark scrollbar thumb must meet WCAG 1.4.11 >= 3:1');
  assert.ok(crRgb(blendRgb(darkSb.rgb, darkSb.a, hexToRgb(darkT['--col-modal'])), hexToRgb(darkT['--col-modal'])) >= 3.0, 'Dark scrollbar thumb on modal must meet WCAG 1.4.11 >= 3:1');
  assert.ok(crRgb(blendRgb(lightSb.rgb, lightSb.a, hexToRgb(lightT['--col-base'])), hexToRgb(lightT['--col-base'])) >= 3.0, 'Light scrollbar thumb must meet WCAG 1.4.11 >= 3:1');
  assert.ok(crRgb(blendRgb(lightSb.rgb, lightSb.a, hexToRgb(lightT['--col-elev'])), hexToRgb(lightT['--col-elev'])) >= 3.0, 'Light scrollbar thumb on elev must meet WCAG 1.4.11 >= 3:1');

  for (const needle of [
    '@media (prefers-contrast: more)',
    'scrollbar-gutter: stable;',
    'overscroll-behavior: contain;',
    'overscroll-behavior-x: contain;',
    'dialog.pola-dialog::-webkit-scrollbar',
    'height: 6px;',
    '@property --fade-start',
    '@property --fade-end',
    'animation-timeline: scroll(self inline);',
    'scrollbar-width: none;',
    'scroll-padding-inline: 44px;',
    '.shelf-nav-btn'
  ]) {
    assert.ok(cssSrc.includes(needle), `app.css missing required scrollbar rule: ${needle}`);
  }
  assert.ok(modalsSrc.includes("document.addEventListener('scroll', onAnyScroll, true)"), 'ContextPopupMenu must close when underlying panes scroll');
  assert.ok(rightPaneSrc.includes('programmaticScrollUntilRef') && rightPaneSrc.includes('onPointerDown={pauseLyricsAutoScroll}'), 'RightPane lyrics scroll must pause auto-scroll on scrollbar drag');
  assert.ok(mainShellSrc.includes('function HorizontalShelf') && !mainShellSrc.includes('h-shelf scroll-x'), 'All horizontal shelves must use HorizontalShelf without dead scroll-x class');
  assert.ok(mainShellSrc.includes('allSongsScrollRafRef') && mainShellSrc.includes('albumsTab,') && mainShellSrc.includes('debouncedQuery,'), 'MainShell must reset scrollTop on tab/sort/group/query change and rAF-throttle All Songs scroll');

  // Verify core i18n file readable from repo root
  assert.ok(fs.existsSync(path.join(repoRoot, 'core/i18n.js')));

  console.log('ALL POLA-UI WEB TESTS PASSED!');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
