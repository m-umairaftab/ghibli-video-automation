import { describe, it, expect } from 'vitest';
import {
  buildFilterComplex,
  buildComposeFfmpegArgs,
  crossfadeOffsets,
  expectedFilmDurationSeconds,
  ResolvedComposeConfig,
  GraphClip,
  ComposeClipInput,
} from '../src/compose/filtergraph.js';

const BASE: ResolvedComposeConfig = {
  transition: 'crossfade',
  transitionSeconds: 0.5,
  fadeInSeconds: 1,
  fadeOutSeconds: 1.5,
  audioNormalize: true,
  audioTargetLufs: -16,
  audioTwoPass: false,
  grade: 'none',
  grain: 0,
  width: 1280,
  height: 720,
  fps: 24,
};

const cfg = (over: Partial<ResolvedComposeConfig> = {}): ResolvedComposeConfig => ({ ...BASE, ...over });

function clips(durations: number[]): GraphClip[] {
  return durations.map((d, i) => ({
    path: `scenes/scene-0${i + 1}/video.mp4`,
    durationSeconds: d,
    hasAudio: true,
    dialogue: [],
    sfx: [],
  }));
}

function composeClips(durations: number[]): ComposeClipInput[] {
  return durations.map((d, i) => ({
    path: `scenes/scene-0${i + 1}/video.mp4`,
    durationSeconds: d,
    hasAudio: true,
    dialogue: [],
    sfx: [],
  }));
}

describe('crossfadeOffsets', () => {
  it('accounts for each earlier overlap shortening the timeline', () => {
    // clips 10, 10, 10 with a 0.5s transition
    expect(crossfadeOffsets(clips([10, 10, 10]), 0.5)).toEqual([9.5, 19]);
  });

  it('handles uneven clip lengths', () => {
    expect(crossfadeOffsets(clips([8, 12, 6]), 1)).toEqual([7, 18]);
  });

  it('is empty for a single clip', () => {
    expect(crossfadeOffsets(clips([10]), 0.5)).toEqual([]);
  });
});

describe('expectedFilmDurationSeconds', () => {
  it('subtracts one transition per cut for a crossfade', () => {
    expect(expectedFilmDurationSeconds(clips([10, 10, 10]), cfg())).toBeCloseTo(29, 5);
  });

  it('is the plain sum for a hard cut', () => {
    expect(expectedFilmDurationSeconds(clips([10, 10, 10]), cfg({ transition: 'cut' }))).toBeCloseTo(30, 5);
  });

  it('is the plain sum for a single clip regardless of transition', () => {
    expect(expectedFilmDurationSeconds(clips([10]), cfg())).toBeCloseTo(10, 5);
  });

  it('degrades a 0-second transition to a cut', () => {
    expect(expectedFilmDurationSeconds(clips([10, 10]), cfg({ transitionSeconds: 0 }))).toBeCloseTo(20, 5);
  });
});

describe('buildFilterComplex — structure', () => {
  it('single clip: no join node, still applies head/tail fades', () => {
    const g = buildFilterComplex(clips([10]), cfg());
    expect(g.filterComplex).not.toContain('xfade');
    expect(g.filterComplex).not.toContain('concat');
    expect(g.filterComplex).toContain('[v0]fade=t=in:st=0:d=1,fade=t=out:st=8.5:d=1.5[vout]');
    expect(g.filterComplex).toContain('[a0]afade=t=in:st=0:d=1,afade=t=out:st=8.5:d=1.5[apre]');
    expect(g.filterComplex).toContain('[apre]alimiter=limit=0.94:level=false[aout]');
    expect(g.videoLabel).toBe('[vout]');
    expect(g.audioLabel).toBe('[aout]');
  });

  it('three clips crossfade: N-1 xfade + N-1 acrossfade nodes, chained to [vjoin]/[ajoin]', () => {
    const fc = buildFilterComplex(clips([10, 10, 10]), cfg()).filterComplex;
    expect((fc.match(/xfade=transition=fade/g) || []).length).toBe(2);
    expect((fc.match(/acrossfade=/g) || []).length).toBe(2);
    expect(fc).toContain('offset=9.5');
    expect(fc).toContain('offset=19');
    expect(fc).toContain('[vjoin]');
    expect(fc).toContain('[ajoin]');
    // final fade sits at total - fadeOut = 29 - 1.5
    expect(fc).toContain('fade=t=out:st=27.5:d=1.5[vout]');
  });

  it('three clips cut: concat nodes, no xfade/acrossfade', () => {
    const fc = buildFilterComplex(clips([10, 10, 10]), cfg({ transition: 'cut' })).filterComplex;
    expect(fc).toContain('concat=n=3:v=1:a=0[vjoin]');
    expect(fc).toContain('concat=n=3:v=0:a=1[ajoin]');
    expect(fc).not.toContain('xfade');
    expect(fc).not.toContain('acrossfade');
  });

  it('dip-to-black uses the fadeblack xfade transition', () => {
    const fc = buildFilterComplex(clips([10, 10]), cfg({ transition: 'dip-to-black' })).filterComplex;
    expect(fc).toContain('xfade=transition=fadeblack');
  });

  it('a 0-second transition degrades to a hard cut', () => {
    const fc = buildFilterComplex(clips([10, 10]), cfg({ transitionSeconds: 0 })).filterComplex;
    expect(fc).toContain('concat=n=2:v=1:a=0');
    expect(fc).not.toContain('xfade');
  });
});

describe('buildFilterComplex — look & audio passes', () => {
  it('grade "ghibli-warm" injects eq + colorbalance; "none" does not', () => {
    expect(buildFilterComplex(clips([10]), cfg({ grade: 'ghibli-warm' })).filterComplex).toMatch(/eq=contrast=.*colorbalance=/);
    expect(buildFilterComplex(clips([10]), cfg({ grade: 'none' })).filterComplex).not.toContain('colorbalance');
  });

  it('grain > 0 injects the noise filter; grain 0 does not', () => {
    expect(buildFilterComplex(clips([10]), cfg({ grain: 8 })).filterComplex).toContain('noise=alls=8:allf=t+u');
    expect(buildFilterComplex(clips([10]), cfg({ grain: 0 })).filterComplex).not.toContain('noise=');
  });

  it('audioNormalize toggles the loudnorm filter with the configured target', () => {
    expect(buildFilterComplex(clips([10]), cfg({ audioNormalize: true, audioTargetLufs: -18 })).filterComplex).toContain(
      'loudnorm=I=-18:TP=-1.5:LRA=11'
    );
    expect(buildFilterComplex(clips([10]), cfg({ audioNormalize: false })).filterComplex).not.toContain('loudnorm');
  });

  it('a clip with no audio track gets matched silence so the timeline stays in sync', () => {
    const noAudio: GraphClip[] = [
      { path: 'a.mp4', durationSeconds: 10, hasAudio: true, dialogue: [], sfx: [] },
      { path: 'b.mp4', durationSeconds: 10, hasAudio: false, dialogue: [], sfx: [] },
    ];
    const fc = buildFilterComplex(noAudio, cfg()).filterComplex;
    expect(fc).toContain('anullsrc=r=48000:cl=stereo,atrim=0:10');
  });

  it('two-pass loudnorm feeds measured values back when a clip carries a measurement', () => {
    const measured: GraphClip[] = [
      {
        path: 'a.mp4',
        durationSeconds: 10,
        hasAudio: true,
        dialogue: [],
        sfx: [],
        loudness: { measured_I: '-31.2', measured_TP: '-12.0', measured_LRA: '4.1', measured_thresh: '-41.3', offset: '0.7' },
      },
    ];
    const fc = buildFilterComplex(measured, cfg({ audioNormalize: true, audioTwoPass: true })).filterComplex;
    expect(fc).toContain('measured_I=-31.2:measured_TP=-12.0:measured_LRA=4.1:measured_thresh=-41.3:offset=0.7:linear=true');
  });

  it('two-pass is ignored when the clip has no measurement (single-pass dynamic loudnorm)', () => {
    const fc = buildFilterComplex(clips([10]), cfg({ audioNormalize: true, audioTwoPass: true })).filterComplex;
    expect(fc).toContain('aresample=48000,loudnorm=I=-16:TP=-1.5:LRA=11,aformat');
    expect(fc).not.toContain('measured_I');
  });
});

describe('buildFilterComplex — dialogue overlay', () => {
  it('mixes a scene\'s dialogue in at its offset before the join', () => {
    const withDlg: GraphClip[] = [
      { path: 's1.mp4', durationSeconds: 10, hasAudio: true, dialogue: [], sfx: [] },
      { path: 's2.mp4', durationSeconds: 10, hasAudio: true, dialogue: [{ inputIndex: 2, offsetSeconds: 3, gainDb: 2 }], sfx: [] },
    ];
    const fc = buildFilterComplex(withDlg, cfg()).filterComplex;
    expect(fc).toContain('[2:a]aresample=48000,adelay=3000:all=1,volume=2dB');
    expect(fc).toContain('[a1_s][a1_x0]amix=inputs=2:duration=first:normalize=0[a1]');
  });

  it('mixes several dialogue lines into the same clip (multiple characters speaking in one scene)', () => {
    const withTwo: GraphClip[] = [
      {
        path: 's1.mp4',
        durationSeconds: 10,
        hasAudio: true,
        dialogue: [
          { inputIndex: 1, offsetSeconds: 1, gainDb: 2 },
          { inputIndex: 2, offsetSeconds: 4, gainDb: 2 },
        ],
        sfx: [],
      },
    ];
    const fc = buildFilterComplex(withTwo, cfg()).filterComplex;
    expect(fc).toContain('[1:a]aresample=48000,adelay=1000:all=1,volume=2dB');
    expect(fc).toContain('[2:a]aresample=48000,adelay=4000:all=1,volume=2dB');
    expect(fc).toContain('[a0_s][a0_x0][a0_x1]amix=inputs=3:duration=first:normalize=0[a0]');
  });

  it('a scene with no dialogue keeps its plain [aN] label', () => {
    const fc = buildFilterComplex(clips([10, 10]), cfg()).filterComplex;
    expect(fc).not.toContain('_x');
    expect(fc).toContain('[a0]');
    expect(fc).toContain('[a1]');
  });
});

describe('buildFilterComplex — sfx overlay', () => {
  it('mixes a scene\'s sfx cue in at its offset before the join, same as dialogue', () => {
    const withSfx: GraphClip[] = [
      { path: 's1.mp4', durationSeconds: 10, hasAudio: true, dialogue: [], sfx: [{ inputIndex: 2, offsetSeconds: 4, gainDb: -6 }] },
    ];
    const fc = buildFilterComplex(withSfx, cfg()).filterComplex;
    expect(fc).toContain('[2:a]aresample=48000,adelay=4000:all=1,volume=-6dB');
    expect(fc).toContain('[a0_s][a0_x0]amix=inputs=2:duration=first:normalize=0[a0]');
  });

  it('mixes dialogue and sfx into the same clip through one amix pass', () => {
    const combined: GraphClip[] = [
      {
        path: 's1.mp4',
        durationSeconds: 10,
        hasAudio: true,
        dialogue: [{ inputIndex: 1, offsetSeconds: 1, gainDb: 2 }],
        sfx: [{ inputIndex: 2, offsetSeconds: 5, gainDb: -8 }],
      },
    ];
    const fc = buildFilterComplex(combined, cfg()).filterComplex;
    expect(fc).toContain('[a0_s][a0_x0][a0_x1]amix=inputs=3:duration=first:normalize=0[a0]');
  });
});

describe('buildFilterComplex — music bed', () => {
  const music = { inputIndex: 3, gainDb: -22, duck: true, fadeSeconds: 2 };

  it('loops + attenuates + fades the music and side-chain-ducks it under the scene audio', () => {
    const fc = buildFilterComplex(clips([10, 10, 10]), cfg(), { music }).filterComplex;
    expect(fc).toContain('[3:a]aresample=48000,volume=-22dB,aloop=loop=-1:size=2e9,atrim=0:29');
    expect(fc).toContain('[abed]asplit=2[abedmix][abedkey]');
    expect(fc).toContain('sidechaincompress=');
    expect(fc).toContain('[abedmix][musduck]amix=inputs=2:duration=first:normalize=0[apre]');
    expect(fc).toContain('alimiter=limit=0.94:level=false[aout]');
  });

  it('duck:false does a straight mix, no sidechain', () => {
    const fc = buildFilterComplex(clips([10, 10]), cfg(), { music: { ...music, duck: false } }).filterComplex;
    expect(fc).toContain('[abed][mus]amix=inputs=2:duration=first:normalize=0[apre]');
    expect(fc).not.toContain('sidechaincompress');
  });

  it('no music => scene audio goes straight to [aout], no [abed]', () => {
    const fc = buildFilterComplex(clips([10, 10]), cfg()).filterComplex;
    expect(fc).not.toContain('[abed]');
    expect(fc).toContain('[aout]');
  });
});

describe('buildFilterComplex — guards', () => {
  it('throws on zero clips', () => {
    expect(() => buildFilterComplex([], cfg())).toThrow(/at least one clip/i);
  });

  it('throws when a clip is too short for the requested transition', () => {
    expect(() => buildFilterComplex(clips([10, 0.8]), cfg({ transitionSeconds: 0.5 }))).toThrow(/too short for a/i);
  });
});

describe('buildComposeFfmpegArgs', () => {
  it('emits one -i per clip, maps the graph outputs, and ends with the output path', () => {
    const args = buildComposeFfmpegArgs(composeClips([10, 10, 10]), cfg(), 'final/film.mp4');
    expect(args.filter((a) => a === '-i').length).toBe(3);
    expect(args).toContain('-filter_complex');
    const mapIdx = args.indexOf('-map');
    expect(args[mapIdx + 1]).toBe('[vout]');
    expect(args).toEqual(expect.arrayContaining(['-map', '[aout]', '-c:v', 'libx264', '-movflags', '+faststart']));
    expect(args[args.length - 1]).toBe('final/film.mp4');
  });

  it('carries the resolved fps through to the output rate', () => {
    const args = buildComposeFfmpegArgs(composeClips([10]), cfg({ fps: 30 }), 'out.mp4');
    const rIdx = args.lastIndexOf('-r');
    expect(args[rIdx + 1]).toBe('30');
  });
});
