// src/lite/motionSignals.ts
// 原版 `stores/motionSignals` 的适配层，只给 Lite 的智能动感用。
//
// 为什么多这一层：1.2.3 的 `useLiteBeatFx` 要读四条「音乐语义」信号
// （musicBody / musicVocals / musicSway / musicVoicing），它们跟着包络模块一起在基座的
// 新分支里，当前 folia-major main 还没有。这里照 drumHitsSink 的老办法：原文件原样
// re-export，只在外面补上缺的四条 MotionValue，上游合进 main 后删掉 vite 里那条适配即可。
//
// 这四条在 Lite 里没有写入端（原生把包络交给 `ingestMusicEnvelope` 那条线），恒为 0，
// 只影响设置页那份诊断快照；画面动感走的是 beatFxLive 那条路，不读这里。

export * from '@/stores/motionSignals.ts?upstream';

import { motionValue } from 'framer-motion';

/** 低音带来的「身体感」。 */
export const musicBody = motionValue(0);

/** 人声能量（原版表现层用它推副歌动作）。 */
export const musicVocals = motionValue(0);

/** 摇摆感：按拍点起伏的低频包络。 */
export const musicSway = motionValue(0);

/** 人声「发声状态」，0 是纯伴奏、1 是实唱。 */
export const musicVoicing = motionValue(0);