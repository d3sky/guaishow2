/*
    kvm-term-engine.js

    Screen-to-text engine for Terminal Mode. A video frame is divided into the
    console's character cell grid; each cell bitmap is compared with glyph
    templates that were recorded while calibrating against the remote console.
    No DOM APIs are touched here, so the same file is used on the page during
    calibration and as a Web Worker while rendering frames.

    Calibration:
      1. the lattice command fills the screen with 'X' characters, which is
         enough to measure the cell pitch (measureGrid)
      2. the reference command prints the printable ASCII table; the two-row
         alternating reference lets us record one template per character and
         re-check a held out copy of each row (learnGlyphs)
*/
(function (root) {
    'use strict';

    const CELL_W_LIMITS = [4, 24];
    const CELL_H_LIMITS = [8, 40];

    
    
    const SEGMENT_A = { first: 32, count: 48 };
    const SEGMENT_B = { first: 80, count: 47 };

    
    
    const LATTICE_CMD = "awk 'BEGIN{for(i=0;i<150;i++){for(j=0;j<500;j++)printf \"X\";printf \"\\n\"}}'";
    const REFERENCE_CMD = "awk 'BEGIN{for(r=0;r<50;r++){s=r%2?80:32;e=r%2?126:79;for(c=s;c<=e;c++)printf \"%c\",c;printf \"\\n\"}}'";

    
    const DEFAULT_COLOR = 255;

    
    const INVERSE_TOL_WEIGHT = 8;

    const PIXEL_BG_MARGIN = 32;

    
    
    

    const POP8 = (() => {
        const t = new Uint8Array(256);
        for (let i = 1; i < 256; i++) t[i] = t[i >> 1] + (i & 1);
        return t;
    })();

    function popcnt(v) {
        return POP8[v & 255] +
            POP8[(v >>> 8) & 255] +
            POP8[(v >>> 16) & 255] +
            POP8[(v >>> 24) & 255];
    }

    function bitmapDistance(a, b) {
        let diff = 0;
        for (let i = 0; i < a.length; i++) diff += popcnt(a[i] ^ b[i]);
        return diff;
    }

    
    
    

    
    
    function scanTone(rgba) {
        const hist = new Uint32Array(256);
        for (let p = 0; p < rgba.length; p += 4) {
            let peak = rgba[p];
            if (rgba[p + 1] > peak) peak = rgba[p + 1];
            if (rgba[p + 2] > peak) peak = rgba[p + 2];
            hist[peak]++;
        }

        let bg = 0;
        for (let v = 1; v < 256; v++) {
            if (hist[v] > hist[bg]) bg = v;
        }
        const darkBg = bg < 128;
        const away = darkBg
            ? (v) => v > bg + PIXEL_BG_MARGIN
            : (v) => v < bg - PIXEL_BG_MARGIN;

        let strokePixels = 0;
        let strokeSum = 0;
        for (let v = 0; v < 256; v++) {
            if (hist[v] && away(v)) {
                strokePixels += hist[v];
                strokeSum += v * hist[v];
            }
        }

        let cut = darkBg ? bg + 60 : bg - 60;
        if (strokePixels > 0) {
            cut = (bg + Math.floor(strokeSum / strokePixels)) >> 1;
        }
        cut = Math.max(0, Math.min(255, cut));

        
        
        const inkOf = darkBg ? (v) => v : (v) => 255 - v;
        let fgInk = 255;
        if (strokePixels > 0) {
            let seen = 0;
            for (let s = 0; s < 256; s++) {
                const v = darkBg ? s : 255 - s;
                if (!away(v)) continue;
                seen += hist[v];
                if (seen >= strokePixels * 0.9) {
                    fgInk = s;
                    break;
                }
            }
        }

        return {
            cut,
            darkBg,
            bgInk: inkOf(bg),
            fgInk
        };
    }

    function makeMask(rgba, cut, darkBg) {
        const mask = new Uint8Array(rgba.length >> 2);
        for (let p = 0, i = 0; p < rgba.length; p += 4, i++) {
            let peak = rgba[p];
            if (rgba[p + 1] > peak) peak = rgba[p + 1];
            if (rgba[p + 2] > peak) peak = rgba[p + 2];
            mask[i] = (darkBg ? peak >= cut : peak <= cut) ? 1 : 0;
        }
        return mask;
    }

    
    
    

    function projectColumns(mask, w, h) {
        const acc = new Float64Array(w);
        for (let y = 0; y < h; y++) {
            const row = y * w;
            for (let x = 0; x < w; x++) acc[x] += mask[row + x];
        }
        return acc;
    }

    function projectRows(mask, w, h) {
        const acc = new Float64Array(h);
        for (let y = 0; y < h; y++) {
            const row = y * w;
            let sum = 0;
            for (let x = 0; x < w; x++) sum += mask[row + x];
            acc[y] = sum;
        }
        return acc;
    }

    
    
    function findPitch(proj, minLag, maxLag) {
        const score = new Float64Array(maxLag + 1);
        let bestLag = minLag;
        let best = -1;
        for (let lag = minLag; lag <= maxLag; lag++) {
            let sum = 0;
            let pairs = 0;
            for (let i = 0; i + lag < proj.length; i++) {
                sum += proj[i] * proj[i + lag];
                pairs++;
            }
            const s = pairs ? sum / pairs : 0;
            score[lag] = s;
            if (s > best) {
                best = s;
                bestLag = lag;
            }
        }
        for (let divisor = minLag; divisor < bestLag; divisor++) {
            if (bestLag % divisor === 0 && score[divisor] >= best * 0.9) {
                return divisor;
            }
        }
        return bestLag;
    }

    
    
    
    function findPhase(proj, pitch) {
        const inkAt = new Float64Array(pitch);
        let lo = Infinity;
        let hi = -Infinity;
        for (let off = 0; off < pitch; off++) {
            let sum = 0;
            for (let i = off; i < proj.length; i += pitch) sum += proj[i];
            inkAt[off] = sum;
            if (sum < lo) lo = sum;
            if (sum > hi) hi = sum;
        }
        const floor = lo + (hi - lo) * 0.05;
        let runStart = 0;
        let runLength = 0;
        for (let off = 0; off < pitch; off++) {
            if (inkAt[off] > floor) continue;
            if (inkAt[(off - 1 + pitch) % pitch] <= floor) continue;
            let len = 0;
            while (len < pitch && inkAt[(off + len) % pitch] <= floor) len++;
            if (len > runLength) {
                runLength = len;
                runStart = off;
            }
        }
        if (runLength === 0) return 0;
        return (runStart + (runLength >> 1)) % pitch;
    }

    
    function refineGeometry(geom, mask) {
        const w = geom.imgW;
        const h = geom.imgH;
        const originX = findPhase(projectColumns(mask, w, h), geom.cellW);
        const originY = findPhase(projectRows(mask, w, h), geom.cellH);
        return Object.assign({}, geom, {
            originX,
            originY,
            cols: Math.floor((w - originX) / geom.cellW),
            rows: Math.floor((h - originY) / geom.cellH)
        });
    }

    
    
    function inkSpan(colProj, rowProj) {
        function span(proj, fraction) {
            let peak = 0;
            for (let i = 0; i < proj.length; i++) {
                if (proj[i] > peak) peak = proj[i];
            }
            const limit = peak * fraction;
            let first = 0;
            let last = proj.length - 1;
            while (first < last && proj[first] <= limit) first++;
            while (last > first && proj[last] <= limit) last--;
            return [first, last];
        }
        const [x0, x1] = span(colProj, 0.2);
        const [y0, y1] = span(rowProj, 0.02);
        return { x0, x1, y0, y1 };
    }

    
    function areaFromInk(geom) {
        const box = geom.inkBox;
        const clamp = (v, max) => Math.max(0, Math.min(max - 1, v));
        const col0 = clamp(Math.floor((box.x0 - geom.originX) / geom.cellW), geom.cols);
        const col1 = clamp(Math.floor((box.x1 - geom.originX) / geom.cellW), geom.cols);
        const row0 = clamp(Math.floor((box.y0 - geom.originY) / geom.cellH), geom.rows);
        const row1 = clamp(Math.floor((box.y1 - geom.originY) / geom.cellH), geom.rows);
        return {
            col0,
            row0,
            cols: col1 - col0 + 1,
            rows: row1 - row0 + 1
        };
    }

    function measureGrid(px, w, h) {
        const tone = scanTone(px);
        const mask = makeMask(px, tone.cut, tone.darkBg);

        let ink = 0;
        for (let i = 0; i < mask.length; i++) ink += mask[i];
        if (ink === 0 || ink > mask.length * 0.6) {
            throw new Error('No text detected on screen; is the remote machine at a text terminal?');
        }

        const colProj = projectColumns(mask, w, h);
        const rowProj = projectRows(mask, w, h);
        const cellW = findPitch(colProj, CELL_W_LIMITS[0], CELL_W_LIMITS[1]);
        const cellH = findPitch(rowProj, CELL_H_LIMITS[0], CELL_H_LIMITS[1]);
        if (cellW < CELL_W_LIMITS[0] || cellW > CELL_W_LIMITS[1] ||
            cellH < CELL_H_LIMITS[0] || cellH > CELL_H_LIMITS[1]) {
            throw new Error('Grid detection failed (cell ' + cellW + 'x' + cellH + '); is the remote machine at a text terminal?');
        }

        const inkBox = inkSpan(colProj, rowProj);
        return refineGeometry({
            imgW: w,
            imgH: h,
            threshold: tone.cut,
            dark: tone.darkBg,
            bgLevel: tone.bgInk,
            fgLevel: tone.fgInk,
            cellW,
            cellH,
            inkBox
        }, mask);
    }

    
    
    

    
    
    function cropCell(mask, w, x0, y0, cw, ch) {
        const rows = new Array(ch);
        for (let y = 0; y < ch; y++) {
            let bits = 0;
            const base = (y0 + y) * w + x0;
            for (let x = 0; x < cw; x++) {
                if (mask[base + x]) bits |= 1 << x;
            }
            rows[y] = bits;
        }
        return rows;
    }

    function inkCount(rows) {
        let n = 0;
        for (let i = 0; i < rows.length; i++) n += popcnt(rows[i]);
        return n;
    }

    
    
    
    function locateReference(mask, w, geom) {
        const sampleCount = Math.min(SEGMENT_A.count, SEGMENT_B.count);
        const cache = [];
        const rowCells = (r) => {
            if (!cache[r]) {
                const cells = [];
                for (let c = 0; c < sampleCount; c++) {
                    cells.push(cropCell(mask, w,
                        geom.originX + c * geom.cellW,
                        geom.originY + r * geom.cellH,
                        geom.cellW, geom.cellH));
                }
                cache[r] = cells;
            }
            return cache[r];
        };
        const filled = (r) => rowCells(r).filter((cell) => inkCount(cell) > 0).length;
        const alike = (r1, r2) => {
            const a = rowCells(r1);
            const b = rowCells(r2);
            let close = 0;
            for (let c = 0; c < sampleCount; c++) {
                if (bitmapDistance(a[c], b[c]) <= 2) close++;
            }
            return close / sampleCount > 0.9;
        };

        for (let r = 0; r + 3 < geom.rows; r++) {
            if (filled(r) < sampleCount - 4 || filled(r + 1) < sampleCount - 4) continue;
            if (alike(r, r + 1)) continue;
            if (!alike(r, r + 2) || !alike(r + 1, r + 3)) continue;
            
            const firstBlankR = inkCount(rowCells(r)[0]) === 0;
            const firstBlankNext = inkCount(rowCells(r + 1)[0]) === 0;
            if (firstBlankR === firstBlankNext) continue;

            const aStart = firstBlankR ? r : r + 1;
            const bStart = firstBlankR ? r + 1 : r;
            const repeats = (start) => {
                const list = [];
                for (let k = start; k < geom.rows && alike(start, k); k += 2) list.push(k);
                return list;
            };
            return { aRows: repeats(aStart), bRows: repeats(bStart) };
        }
        return null;
    }

    function learnGlyphs(px, w, h, lattice) {
        if (w !== lattice.imgW || h !== lattice.imgH) {
            throw new Error('Video resolution changed during calibration');
        }
        const mask = makeMask(px, lattice.threshold, lattice.dark);
        const geom = refineGeometry(lattice, mask);
        const area = areaFromInk(geom);
        delete geom.inkBox;
        if (area.cols < SEGMENT_A.count) {
            throw new Error('Remote terminal is too narrow (' + area.cols +
                ' columns, need ' + SEGMENT_A.count + ')');
        }

        const reference = locateReference(mask, w, geom);
        if (!reference) {
            throw new Error('Could not locate the reference character grid on screen');
        }

        
        
        const holdOut = (rows) => (rows.length > 1 ? rows.pop() : -1);
        const verifyA = holdOut(reference.aRows);
        const verifyB = holdOut(reference.bRows);

        const cw = geom.cellW;
        const ch = geom.cellH;
        const glyphs = {};

        const recordSegment = (rows, firstCode, count) => {
            for (let c = 0; c < count; c++) {
                const votes = new Uint16Array(cw * ch);
                for (const row of rows) {
                    const cell = cropCell(mask, w, geom.originX + c * cw, geom.originY + row * ch, cw, ch);
                    for (let y = 0; y < ch; y++) {
                        const bits = cell[y];
                        const line = y * cw;
                        for (let x = 0; x < cw; x++) {
                            votes[line + x] += (bits >>> x) & 1;
                        }
                    }
                }
                const tpl = new Array(ch);
                for (let y = 0; y < ch; y++) {
                    let bits = 0;
                    for (let x = 0; x < cw; x++) {
                        if (votes[y * cw + x] * 2 > rows.length) bits |= 1 << x;
                    }
                    tpl[y] = bits;
                }
                glyphs[firstCode + c] = tpl;
            }
        };
        recordSegment(reference.aRows, SEGMENT_A.first, SEGMENT_A.count);
        recordSegment(reference.bRows, SEGMENT_B.first, SEGMENT_B.count);

        const calibration = Object.assign({ version: 2 }, geom, { area, glyphs });

        
        const text = new Renderer(calibration).render(px, w, h);
        let hits = 0;
        let total = 0;
        const checkRow = (row, firstCode, count) => {
            if (row < 0) return;
            for (let c = 0; c < count; c++) {
                total++;
                if (text.chars[row * text.cols + c] === firstCode + c) hits++;
            }
        };
        checkRow(verifyA, SEGMENT_A.first, SEGMENT_A.count);
        checkRow(verifyB, SEGMENT_B.first, SEGMENT_B.count);

        return { calibration, accuracy: total ? hits / total : 1 };
    }

    
    
    

    
    
    function paletteIndex(r, g, b) {
        const peak = Math.max(r, g, b);
        const low = Math.min(r, g, b);
        if (peak < 1 || peak - low < 24 || peak - low < peak * 0.25) return DEFAULT_COLOR;
        const gain = 255 / peak;
        const level = (v) => Math.min(3, Math.round(v * gain / 85));
        return (level(r) << 4) | (level(g) << 2) | level(b);
    }

    
    
    

    function growBitmap(src, srcStart, dst, dstStart, height, mask) {
        for (let y = 0; y < height; y++) {
            let bits = 0;
            for (let k = y - 1; k <= y + 1; k++) {
                if (k < 0 || k >= height) continue;
                const r = src[srcStart + k];
                bits |= r | (r << 1) | (r >>> 1);
            }
            dst[dstStart + y] = bits & mask;
        }
    }

    function Renderer(cal) {
        this.cal = cal;
        const ch = cal.cellH;
        const widthMask = (1 << cal.cellW) - 1;
        const codes = Object.keys(cal.glyphs).map(Number).sort((a, b) => a - b);

        this.codes = Uint8Array.from(codes);
        this.tpl = new Uint32Array(codes.length * ch);
        this.dtpl = new Uint32Array(codes.length * ch);
        codes.forEach((code, i) => {
            const rows = cal.glyphs[code];
            for (let y = 0; y < ch; y++) this.tpl[i * ch + y] = (rows[y] || 0) >>> 0;
            growBitmap(this.tpl, i * ch, this.dtpl, i * ch, ch, widthMask);
        });

        this.full = widthMask;
        this.cell = new Uint32Array(ch);
        this.dcell = new Uint32Array(ch);
        this.inv = new Uint32Array(ch);
        this.levels = new Uint8Array(cal.cellW * ch);
        this.dist = 0;
        this.tol = 0;
        this.prevRows = null;
    }

    
    
    
    
    
    Renderer.prototype.match = function (cell, tolWeight) {
        const ch = this.cal.cellH;
        const tpl = this.tpl;
        const dtpl = this.dtpl;
        const count = this.codes.length;
        const dcell = this.dcell;
        const tw = tolWeight || 2;

        growBitmap(cell, 0, dcell, 0, ch, this.full);

        let bestIdx = 0;
        let bestScore = Infinity;
        let bestExact = 0;
        let bestTol = 0;

        for (let i = 0; i < count; i++) {
            const base = i * ch;
            let exact = 0;
            let tol = 0;
            for (let y = 0; y < ch; y++) {
                if (exact + tw * tol >= bestScore) break;
                const c = cell[y];
                const t = tpl[base + y];
                exact += popcnt(c ^ t);
                tol += popcnt(c & ~dtpl[base + y]) + popcnt(t & ~dcell[y]);
            }
            const score = exact + tw * tol;
            if (score < bestScore) {
                bestScore = score;
                bestExact = exact;
                bestTol = tol;
                bestIdx = i;
                if (score === 0) break;
            }
        }

        this.dist = bestExact;
        this.tol = bestTol;
        return this.codes[bestIdx];
    };

    
    
    
    Renderer.prototype.goodMatch = function (ink) {
        return this.dist <= Math.floor(ink / 3) || this.tol <= Math.max(1, Math.floor(ink / 8));
    };

    
    
    
    
    
    
    
    Renderer.prototype.matchInverse = function (px, w, x0, y0, cell, barLevel) {
        const cal = this.cal;
        const cw = cal.cellW;
        const ch = cal.cellH;
        const dark = cal.dark;

        let r0 = -1;
        let r1 = -1;
        for (let y = 0; y < ch; y++) {
            if (popcnt(cell[y]) * 4 > cw) {
                if (r0 < 0) r0 = y;
                r1 = y;
            }
        }
        let c0 = -1;
        let c1 = -1;
        for (let x = 0; x < cw; x++) {
            let n = 0;
            for (let y = 0; y < ch; y++) n += (cell[y] >>> x) & 1;
            if (n * 4 > ch) {
                if (c0 < 0) c0 = x;
                c1 = x;
            }
        }
        if (r0 < 0 || c0 < 0) return -1;

        
        const levels = this.levels;
        for (let y = r0; y <= r1; y++) {
            const row = y * cw;
            let p = ((y0 + y) * w + x0 + c0) * 4;
            for (let x = c0; x <= c1; x++, p += 4) {
                let peek = px[p];
                if (px[p + 1] > peek) peek = px[p + 1];
                if (px[p + 2] > peek) peek = px[p + 2];
                levels[row + x] = dark ? peek : 255 - peek;
            }
        }

        const cutInk = dark ? cal.threshold : 255 - cal.threshold;
        const bgInk = cal.bgLevel !== undefined ? cal.bgLevel : 0;
        const fgInk = cal.fgLevel !== undefined ? cal.fgLevel : 2 * cutInk - bgInk;
        const proportional = Math.max(0.2, Math.min(0.8,
            (cutInk - bgInk) / Math.max(1, fgInk - bgInk)));

        const out = this.inv;
        let anyInk = false;
        let bestCode = -1;
        let bestScore = Infinity;
        let bestExact = 0;
        let bestTol = 0;

        for (const ratio of [proportional, 0.25, 0.5, 0.7]) {
            const limit = barLevel - ratio * (barLevel - bgInk);
            out.fill(0);
            let ink = 0;
            for (let y = r0; y <= r1; y++) {
                let bits = 0;
                const row = y * cw;
                for (let x = c0; x <= c1; x++) {
                    if (levels[row + x] < limit) bits |= 1 << x;
                }
                out[y] = bits;
                ink += popcnt(bits);
            }
            if (ink === 0) continue;
            anyInk = true;

            const code = this.match(out, INVERSE_TOL_WEIGHT);
            if (code !== 32 && !this.goodMatch(ink)) continue;
            const score = this.dist + INVERSE_TOL_WEIGHT * this.tol;
            if (score < bestScore) {
                bestScore = score;
                bestCode = code;
                bestExact = this.dist;
                bestTol = this.tol;
                if (this.tol === 0 && this.dist <= (ink >> 3)) break;
            }
        }

        if (!anyInk) {
            this.dist = 0;
            this.tol = 0;
            return 32;
        }
        this.dist = bestExact;
        this.tol = bestTol;
        return bestCode;
    };

    
    
    
    Renderer.prototype.stripEdges = function (cell, out) {
        const cw = this.cal.cellW;
        const ch = this.cal.cellH;
        for (let y = 0; y < ch; y++) out[y] = cell[y];

        let trimmed = false;
        const rowSolid = (y) => popcnt(out[y]) * 4 >= cw * 3;
        const rowMargin = ch >> 2;
        for (let y = 0; y < rowMargin && rowSolid(y); y++) {
            out[y] = 0;
            trimmed = true;
        }
        for (let y = ch - 1; y >= ch - rowMargin && rowSolid(y); y--) {
            out[y] = 0;
            trimmed = true;
        }

        const colSolid = (x) => {
            let n = 0;
            for (let y = 0; y < ch; y++) n += (out[y] >>> x) & 1;
            return n * 4 >= ch * 3;
        };
        let dropColumns = 0;
        const colMargin = cw >> 2;
        for (let x = 0; x < colMargin && colSolid(x); x++) dropColumns |= 1 << x;
        for (let x = cw - 1; x >= cw - colMargin && colSolid(x); x--) dropColumns |= 1 << x;

        if (!trimmed && !dropColumns) return -1;
        let ink = 0;
        for (let y = 0; y < ch; y++) {
            out[y] &= ~dropColumns;
            ink += popcnt(out[y]);
        }
        return ink;
    };

    
    
    
    
    Renderer.prototype.render = function (px, w, h) {
        const cal = this.cal;
        if (w !== cal.imgW || h !== cal.imgH) {
            throw new Error('Calibrated at ' + cal.imgW + 'x' + cal.imgH + ' but the video is ' +
                w + 'x' + h + '; please recalibrate');
        }
        const cols = cal.cols;
        const rows = cal.rows;
        const cw = cal.cellW;
        const ch = cal.cellH;
        const ox = cal.originX;
        const oy = cal.originY;
        const cut = cal.threshold;
        const dark = cal.dark;
        const total = cols * rows;
        const cellArea = cw * ch;

        if (!this.prevRows) {
            this.prevRows = new Uint32Array(total * ch);
            this.prevChars = new Uint8Array(total);
            this.prevFlags = new Uint8Array(total);
            this.hasPrev = false;
        }
        const prevRows = this.prevRows;
        const prevChars = this.prevChars;
        const prevFlags = this.prevFlags;
        const chars = new Uint8Array(total);
        const colors = new Uint8Array(total);
        const flags = new Uint8Array(total);
        const cell = this.cell;
        const scratch = this.inv;

        for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
                const idx = r * cols + c;
                const cacheBase = idx * ch;
                let unchanged = this.hasPrev;
                let ink = 0;
                let sumR = 0;
                let sumG = 0;
                let sumB = 0;
                let sumPeak = 0;

                for (let y = 0; y < ch; y++) {
                    let p = ((oy + r * ch + y) * w + ox + c * cw) * 4;
                    let bits = 0;
                    for (let x = 0; x < cw; x++, p += 4) {
                        const R = px[p];
                        const G = px[p + 1];
                        const B = px[p + 2];
                        let peak = R;
                        if (G > peak) peak = G;
                        if (B > peak) peak = B;
                        if (dark ? peak >= cut : peak <= cut) {
                            bits |= 1 << x;
                            ink++;
                            sumPeak += peak;
                            sumR += R;
                            sumG += G;
                            sumB += B;
                        }
                    }
                    cell[y] = bits;
                    if (unchanged && prevRows[cacheBase + y] !== bits) unchanged = false;
                }

                colors[idx] = ink ? paletteIndex(sumR / ink, sumG / ink, sumB / ink) : DEFAULT_COLOR;
                if (unchanged) {
                    chars[idx] = prevChars[idx];
                    flags[idx] = prevFlags[idx];
                    continue;
                }
                for (let y = 0; y < ch; y++) prevRows[cacheBase + y] = cell[y];

                let code = 32;
                let inverse = 0;

                if (ink * 2 > cellArea) {
                    
                    
                    const barLevel = dark ? sumPeak / ink : 255 - sumPeak / ink;
                    const invCode = this.matchInverse(px, w, ox + c * cw, oy + r * ch, cell, barLevel);
                    if (invCode >= 0) {
                        code = invCode;
                        inverse = 1;
                    }
                }

                if (ink > 0 && !inverse) {
                    code = this.match(cell);
                    if (code !== 32 && !this.goodMatch(ink)) {
                        code = 63; 
                        const left = this.stripEdges(cell, scratch);
                        if (left === 0) {
                            code = 32;
                        } else if (left > 0) {
                            const retry = this.match(scratch);
                            if (retry === 32 || this.goodMatch(left)) code = retry;
                        }
                    }
                }

                chars[idx] = code;
                flags[idx] = inverse;
                prevChars[idx] = code;
                prevFlags[idx] = inverse;
            }
        }

        this.hasPrev = true;
        return { cols, rows, chars, colors, flags };
    };

    
    
    function textOf(grid, c0, r0, c1, r1) {
        const lines = [];
        for (let r = r0; r < r1; r++) {
            let line = '';
            const base = r * grid.cols;
            for (let c = c0; c < c1; c++) line += String.fromCharCode(grid.chars[base + c]);
            lines.push(line.replace(/\s+$/, ''));
        }
        while (lines.length && lines[lines.length - 1] === '') lines.pop();
        while (lines.length && lines[0] === '') lines.shift();
        return lines.join('\n');
    }

    root.KvmTermEngine = {
        LATTICE_CMD,
        REFERENCE_CMD,
        DEFAULT_COLOR,
        measureGrid,
        learnGlyphs,
        Renderer,
        textOf
    };

    
    
    

    const inWorker = typeof WorkerGlobalScope !== 'undefined' && root instanceof WorkerGlobalScope;
    if (!inWorker) return;

    let workerRenderer = null;
    let frameCanvas = null;
    let frameCtx = null;

    root.onmessage = function (event) {
        const msg = event.data;
        if (msg.type === 'calibration') {
            workerRenderer = msg.calibration ? new Renderer(msg.calibration) : null;
            return;
        }
        if (msg.type !== 'frame') return;

        try {
            if (!workerRenderer) throw new Error('Not calibrated');
            let px;
            let w;
            let h;
            if (msg.bitmap) {
                w = msg.bitmap.width;
                h = msg.bitmap.height;
                if (!frameCanvas || frameCanvas.width !== w || frameCanvas.height !== h) {
                    frameCanvas = new OffscreenCanvas(w, h);
                    frameCtx = frameCanvas.getContext('2d', { willReadFrequently: true });
                }
                frameCtx.drawImage(msg.bitmap, 0, 0);
                msg.bitmap.close();
                px = frameCtx.getImageData(0, 0, w, h).data;
            } else {
                w = msg.width;
                h = msg.height;
                px = new Uint8ClampedArray(msg.buffer);
            }
            const started = performance.now();
            const text = workerRenderer.render(px, w, h);
            text.ms = performance.now() - started;
            root.postMessage(
                { type: 'text', id: msg.id, text },
                [text.chars.buffer, text.colors.buffer, text.flags.buffer]
            );
        } catch (err) {
            if (msg.bitmap) msg.bitmap.close();
            root.postMessage({ type: 'error', id: msg.id, message: err.message });
        }
    };
})(typeof self !== 'undefined' ? self : this);
