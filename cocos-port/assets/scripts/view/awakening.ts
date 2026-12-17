import type { DollId, GardenMergeStep } from '../core/game-core';
import { CONFIG, GARDEN, ITEMS } from '../core/game-core';
import type { Ctx2D } from './ctx2d';
import type { GardenKit } from './garden-view';
import { EVOLUTION } from './garden-evolution';
import { clamp01, easeOutBack } from './ease';

const { sin, cos, PI, abs } = Math;
const TAU = 2 * PI;
const ink = '#622F29', milk = '#FFF7DD';
export const AWAKENING_SECONDS = 9.6;

function smooth(a: number, b: number, t: number): number {
  const p = clamp01((t - a) / (b - a));
  return p * p * (3 - 2 * p);
}

// 每个动作以静止姿态起落。位移为样板坐标，旋转为弧度，形变绕团子自身中心。
type Pose = [number, number, number, number];
type Move = (u: number, lift: number, wave: number) => Pose;
const moves: Record<DollId, [string, Move]> = {
  cat: ['双翼觉醒', (_, h, w) => [0, -6*h, -.045*w, .02*w]],
  rabbit: ['月弦跳跃', (_, h, w) => [-52*w, -92*h*h, -.33*w, -.14*h]],
  bear: ['蜂蜜重拍', (u,h,w) => [0, 28*abs(w)-39*h, .12*w, .21*abs(w)*h]],
  strawberry: ['绯樱旋舞', (u,h,w) => [44*w, -36*h, TAU*smooth(.13,.88,u), .06*w]],
  shiba: ['烈焰虎扑', (u,h,w) => [32*w, -51*h+52*h**6, -.24*w, -.17*w]],
  unicorn: ['红莲腾空', (u,h,w) => [-28*w, -106*h, .39*h*cos(TAU*u), -.13*h]],
  sheep: ['踏云三跳', (u,h,w) => [31*w, -62*abs(sin(3*PI*u)), .16*w, .09*sin(6*PI*u)]],
  mouse: ['折电闪移', (u,h,w) => [88*h*Math.asin(sin(5*PI*u)), -35*w, .31*w, .12*h]],
  blueberry: ['极光漫游', (u,h,w) => [69*w, -40*sin(4*PI*u), -.21*h, -.03*w]],
  cheese: ['晶簇加冕', (_,h,w) => [0, -56*h**4, .18*w, .18*h-.26*h**4]],
  pig: ['泡泡鼓气', (u,h,w) => [14*w, -39*h, .09*w, .26*h**3]],
  potato: ['岩甲震地', (u,h,w) => [13*sin(10*PI*u)*h, -44*w, .07*w, .24*Math.max(0,-w)]],
  avocado: ['新芽探头', (_,h,w) => [26*h, 25*w, .47*h, .14*w]],
  octopus: ['潮汐潜游', (u,h,w) => [-61*w, 46*sin(4*PI*u)*h, -.42*w, .13*w]],
  corn: ['金穗摇铃', (u,h,w) => [34*sin(4*PI*u)*h, -24*h, .48*h*sin(4*PI*u), -.1*h]],
  chocolate: ['可可融化', (_,h,w) => [0, 39*h**3, -.08*w, .32*h**3]],
  tomato: ['赤霞飞驰', (_,h,w) => [96*w, -69*h, .52*w, -.08*h]],
  watermelon: ['浪尖回旋', (_,h,w) => [-90*w, -54*h*h, -.66*w, .11*w]],
  onion: ['珠光行礼', (_,h,w) => [-28*h, 27*h, -.45*h, .08*h]],
  carrot: ['疾风突进', (u,h,w) => [110*w**3, -28*h, .81*w, .17*w*w]],
  cucumber: ['清泉涌动', (u,h,w) => [16*w, -104*h**5, .15*w, .18*h-.39*h**5]],
  eggplant: ['星夜施法', (u,h,w) => [35*h*cos(4*PI*u), -58*h, .35*sin(4*PI*u), -.04*h]],
  donut: ['彩虹滚环', (u,h,w) => [89*w, -30*abs(w), 2*w, .05*h]],
  cookie: ['流星俯冲', (_,h,w) => [79*h*w, -79*w, .51*h, -.16*h]],
  pineapple: ['骄阳抛冠', (_,h,w) => [0, 16*w, -.22*w, .14*w]],
  pomegranate: ['红玉绽放', (_,h,w) => [-10*w, -31*h, -.32*w, .2*h**4]],
  tangyuan: ['满月翻身', (u,h,w) => [0, -80*h, -TAU*smooth(0,1,u), .1*h]],
  matcha: ['茶叶飘落', (u,h,w) => [65*h*sin(5*PI*u), -62*w, .44*w, -.05*h]],
  persimmon: ['灯笼轻荡', (_,h,w) => [81*w, -38*w*w, -.61*w, .07*h]],
  mushroom: ['萤火探舞', (u,h,w) => [-46*h, -33*abs(w), -.4*h*cos(4*PI*u), .11*w]],
  durian: ['雷霆蓄势', (u,h,w) => [9*h*sin(18*PI*u), -69*h**8, .21*h*sin(12*PI*u), .16*h]],
  melon: ['藤蔓绕环', (u,h,w) => [65*w, 54*h*h, .69*w, -.09*h]],
  lotus: ['并蒂浮莲', (_,h,w) => [11*w, -74*h*h, -.14*w, -.2*h+.16*h**4]],
  pumpkin: ['星灯弹跳', (u,h,w) => [55*h, -72*abs(w), .36*w, .23*h*cos(4*PI*u)]],
  broccoli: ['古森拔节', (_,h,w) => [0, -87*h+19*w, .23*w, -.23*h]],
  kiwi: ['青羽滑翔', (u,h,w) => [-100*w, -45*h+19*w, .55*w, .09*h]],
  octopus2: ['珊瑚旋涡', (u,h,w) => [65*w*h, 49*sin(4*PI*u), TAU*u, .16*w]],
  chestnut: ['栗壳冲撞', (_,h,w) => [-85*w**3, 30*h*h, -.72*w, .15*h]],
  coconut: ['海风摇摆', (u,h,w) => [54*sin(4*PI*u), -20*h, .5*sin(4*PI*u), .08*w]],
};

function portraitKey(id: DollId): string {
  return id === 'cat' ? 'awakening/cat-3' : 'awakening/face-' + id;
}

export function awakeningPending(ctx: Ctx2D, id: DollId): boolean {
  return ctx.isSpritePending('awakening/sky0') || ctx.isSpritePending(portraitKey(id))
    || ctx.isSpritePending('evo/' + id + '-crest');
}

export function awakeningReady(ctx: Ctx2D, id: DollId): boolean {
  const stage = ctx.hasSprite('awakening/sky0');
  const portrait = ctx.hasSprite(portraitKey(id));
  const ornaments = ctx.hasSprite('evo/' + id + '-crest');
  return stage && portrait && ornaments;
}

/** 按 540 × 960 手账原稿排版。只延展天空，角色、星盘和字牌保持等比。 */
export function drawAwakening(ctx: Ctx2D, kit: GardenKit, step: GardenMergeStep, t: number,
  title: string, progress: string, top: number, bottom: number): void {
  const { id, tier } = step;
  const [action, move] = moves[id];
  const s = (a: number, b: number) => smooth(a, b, t);
  const pulse = (at: number, width: number) => Math.exp(-(((t-at)/width)**2));
  const dark = s(.94,1.94), day = s(4.51,5.87), lock = s(6.55,7.44);
  const light = dark > .42, textColor = light ? milk : ink;
  const scale = CONFIG.W / 540;
  ctx.save();
  ctx.scale(scale, scale);
  const start = Math.min(0, top / scale), end = Math.max(960, bottom / scale);
  function at(x: number, y: number, angle = 0, alpha = 1): void {
    ctx.save();
    ctx.translate(x,y);
    if (angle) ctx.rotate(angle);
    if (alpha < 1) ctx.globalAlpha *= clamp01(alpha);
  }
  function pic(key: string, x: number, y: number, w: number, h = w, angle = 0, alpha = 1): void {
    if (alpha <= .001 || w < .1 || h < .1) return;
    at(x,y,angle,alpha);
    ctx.spriteSized('awakening/' + key,w,h);
    ctx.restore();
  }
  function emblem(x: number, y: number, r: number, angle = 0): void {
    if (r < .1) return;
    if (id === 'cat') pic('sun',x,y,r*2.67,r*2.67,angle);
    else {
      at(x,y,angle);
      ctx.spriteSized('evo/' + id + '-crest',r*2,r*2);
      ctx.restore();
    }
  }
  function label(txt: string, x: number, y: number, size: number, color = textColor): void {
    kit.label(txt,x,y,{ size, color, weight: 900 });
  }
  function dial(r: number, angle: number, alpha: number): void {
    pic(light ? 'dial1' : 'dial0',0,0,2.16*r,2.16*r,angle,alpha);
  }
  function wings(open: number): void {
    const flap = .047*sin(6*t)-.12*pulse(5.81,.17);
    for (const side of [-1,1]) {
      at(17*side,7);
      ctx.scale(side,1);
      for (let i=6;i>=0;i--) {
        const k = easeOutBack(smooth(0,.69,open-i*.05));
        if (k <= .001) continue;
        const span = [138,146,148,137,121,99,84][i]-16;
        at(0,0,-1.36+(.35+i*.254+flap*(1-i*.065))*k);
        ctx.scale(span*(.42+.58*k)/120,.32+.68*k);
        pic('wing'+(i%2),60,0,128,48);
        ctx.restore();
      }
      const edge = .76*easeOutBack(smooth(.16,.66,open));
      at(15,-1,flap*.6);
      ctx.scale(edge,edge);
      if (edge>.01) pic('cat-trim',34,0,78,60);
      ctx.restore();
      at(8,23,.2*sin(t*5));
      pic('cat-cape',46,21,128,72);
      ctx.restore();
      ctx.restore();
    }
  }
  function doll(level: number, expression: string, open = 1): void {
    if (id === 'cat') {
      if (level === 4) wings(open);
      pic('cat-'+Math.min(level,3),0,0,164,180);
      pic('eyes-'+expression,0,0,64);
      if (expression==='wink') {
        const wave = s(7.61,7.89)-s(8.24,8.55);
        pic('cat-paw',-39,32-wave*20,34,34,-.55*wave);
      }
      return;
    }
    const key = 'evo/'+id+'-';
    if (level === 4) {
      at(0,0);
      ctx.scale(.1+.9*easeOutBack(open),.35+.65*open+.05*sin(t*6));
      ctx.spriteAt(key+'legend');
      ctx.restore();
    }
    if (level >= 3) ctx.spriteAt(key+'cape');
    if (level > 1 && id !== 'rabbit') ctx.spriteAt(key+'bud');
    pic('face-'+id,0,0,120);
    if (level > 1) ctx.spriteAt(key+'cheek');
    pic('eyes-'+expression,0,0,64);
    if (level >= 3) {
      at(0, id === 'pineapple' && level === tier ? -48*pulse(5.97,.31) : 0);
      ctx.spriteAt(key+'crown');
      ctx.restore();
    }
  }

  const h = end-start, y = start+h/2;
  if (dark<1) pic('sky0',270,y,540,h);
  if (day<1) pic('sky1',270,y,540,h,0,dark);
  pic('sky2',270,y,540,h,0,day);
  at(270,445-46*lock+sin(78*t)*pulse(4.59,.11)*5);
  if (t>1.24 && t<4.87) {
    const f = s(1.24,3.52);
    pic('rays',0,0,1160,1160,t*t*.12,.25*f);
    for (let i=0;i<28;i++) {
      const p = (i*.618+t*.84)%1, r = (1-p)*391, a = i*2.4+4*p;
      pic('spark',r*cos(a),r*sin(a),10,13,a,sin(p*PI)*f);
    }
    pic('glow',0,0,366*f);
    if (t<3.51) emblem(0,0,36*f,t*3);
  }
  if (t<3.42) {
    dial(215,.09*t+.77*s(1.47,3.39),.77);
    dial(112-43*s(1.49,3.42),-t*.35,.48);
    at(0,0,0,1-s(3.2,3.4));
    for (let i=0;i<3;i++) {
      for (let j=t>1.28 ? 12 : 0;j>=0;j--) {
        const u = t-.028*j, k = smooth(1.28,3.36,u);
        const r = 138+26*smooth(.64,1.36,u)-160*k*k, a = i*TAU/3-PI/2+.15*sin(3*u)+k*8.35;
        const x = cos(a)*r, y = sin(a)*r*(1-.42*sin(k*PI))+6*sin(u*4+i);
        if (j) {
          pic('spark',x,y,24-j*1.6,42-j*2,a,(1-j/13)*s(1.28,1.75));
          continue;
        }
        const size = 1+sin(t*4+i)*.018+.1*pulse(.74+i*.1,.15)-s(2.7,3.37)*.86;
        pic('glow',x,y,194*size);
        at(x,y,.09*sin(t*4+i)+.23*sin(a)*s(1.3,2.2));
        ctx.scale(size,size);
        doll(tier-1,t>1.05?'rest':'joy');
        ctx.restore();
        const pull = s(.58,1.48);
        emblem(x*(1-pull*.59),y*(1-pull*.59),pull*17,t*2);
      }
    }
    ctx.restore();
  }
  if (t>2.96 && t<4.76) {
    dial(155+22*sin(t*3),2*t,.9*s(3,3.6));
    dial(226,-.57*t,.7*s(3.03,3.64));
    const r = (84+6*sin(t*6)-18*s(4.12,4.41)+16*s(4.42,4.64))*s(3,3.55);
    pic('glow',0,0,r*5.1);
    pic('seed0',0,0,r*2.14);
    pic('seed1',0,0,r*2.14,r*2.14,0,s(3.57,4.29));
    emblem(0,0,r*.44,-.4*t);
  }
  if (t>4.54) {
    const spread = s(4.54,5.55), wake = s(4.78,5.48);
    pic('glow',0,0,716);
    pic('rays',0,0,1470,1470,.112*t,.57*spread);
    pic('disc',0,0,380*spread);
    dial(229*spread,-t*.13,.94);
    dial(190*spread,t*.19,.95);
    // 让印记沿角色的动作轨迹依次跟随，转身时分开，落定时收回星盘。
    if (id !== 'cat' && t>5.25 && t<7.24) {
      for (let i=4;i>0;i--) {
        const phase = clamp01((t-5.25-i*.1)/1.58);
        const envelope = sin(PI*phase);
        if (envelope<.01) continue;
        const [x,y,turn] = move(phase,envelope,sin(TAU*phase));
        const angle = turn + phase*PI + i*.52;
        const radius = (139+15*i)*envelope;
        for (const side of [-1,1]) {
          emblem(x*.55+side*radius*cos(angle),y*.55+side*radius*sin(angle),
            (23-2*i)*envelope,angle);
        }
      }
    }
    const u = clamp01((t-5.25)/1.58);
    const [dx,dy,rotation,squash] = move(u,sin(PI*u),sin(TAU*u));
    const wink = s(7.61,7.89)-s(8.24,8.55);
    const k = (1.63+.16*pulse(5.14,.21)-.03*lock+.02*sin(t*4))*(1-.24*abs(dx)/100);
    at(dx,dy-4+sin(t*3)*6,rotation-.05*wink);
    ctx.scale(k*(1+squash),k/(1+squash));
    if (wake<1) {
      at(0,0,0,1-wake);
      pic('shade',0,0,160,180);
      emblem(0,-23,13);
      ctx.restore();
    }
    at(0,0,0,wake);
    doll(tier,t<5.42?'rest':t<6.36?'open':wink>.5?'wink':'joy',clamp01((t-5.05)/1.29));
    ctx.restore();
    ctx.restore();
    pic('glow',0,-219,110*spread);
    emblem(0,-219,30*spread,.1*sin(t));
    for (let i=0;i<36;i++) {
      const p = clamp01((t-4.53-(i%7)*.06)/(1.05+(i%9)*.23));
      if (!p || p===1) continue;
      const a = i*2.4, r = 73+(1-(1-p)**3)*(163+(i*131)%305);
      const x = r*cos(a), y = r*sin(a)+141*p*p;
      if (i%6===0 && id!=='cat') emblem(x,y,18*sin(PI*p),a+5*p);
      else pic('spark',x,y,19,36,a+13*p,sin(PI*p));
    }
    for (let i=0;i<18;i++) {
      const a = i*2.4+t*.13, r = 129+(i*71)%127, w = 7+6*cos(5*t+20*i);
      pic('spark',cos(a)*r,sin(a)*r,w,w*1.4,t*.2);
    }
  }
  ctx.restore();
  const flash = pulse(3.33,.096)*.71+pulse(4.6,.113)+pulse(5.91,.15)*.18;
  if (flash>.001) {
    at(0,0,0,flash);
    ctx.fillStyle = '#FFFAD8';
    ctx.fillRect(0,start,540,h);
    ctx.restore();
  }
  pic(light?'frame1':'frame0',270,y,540,h);
  label('团 子 进 化 手 账',270,68,16);
  const rank = GARDEN.tierNames[tier];
  const stage = t<1.35?'三星共鸣':t<3.38?'星轨汇聚':t<4.6?id==='cat'?'日轮破茧':'星印破茧':
    t<5.25?id==='cat'?'日纹点亮':'印记点亮':t<6.9?tier===4?action:rank+'觉醒':rank+'降临';
  label(stage.split('').join(' '),270,118,34);
  if (t<1.5 || (t>1.52 && t<4.49)) {
    const first = t<1.5, cy = first?776:794;
    at(0,cy,0,first?1-s(1,1.5):s(1.52,1.91)*(1-s(4.16,4.49)));
    kit.card(90,-26,360,96,24,first?'#FFF5DC':'#221E47',0);
    label(first?GARDEN.tierNames[tier-1]+ITEMS[id].name+'  ×  3':t<3.34?EVOLUTION[id][0]+'正在共鸣':'光从裂缝里醒来',270,0,23,first?ink:milk);
    label(first?'同款同级  ·  三合一':'Lv.'+(tier-1)+'   '+GARDEN.tierNames[tier-1]+'    →    Lv.'+tier+'   '+rank,270,40,16,first?ink:milk);
    ctx.restore();
  }
  if (t>6.64) {
    const p = easeOutBack(clamp01((t-6.64)/.79));
    at(270,705+245*(1-p),-.015);
    ctx.scale(.84+.16*p,.84+.16*p);
    pic('card',0,0,510,200);
    emblem(-160,-17,18); emblem(160,-17,18);
    label(title,0,-15,Math.min(45,270/title.length),ink);
    label('Lv.'+tier+'   '+rank,0,-69,20,'#FFF3AE');
    ctx.restore();
  }
  if (t>7.09) {
    at(0,0,0,s(7.09,7.49));
    label(rank+'形态已收录',270,787,19,ink);
    for (let i=1;i<=tier;i++) {
      const x = 270+(i-(tier+1)/2)*105;
      ctx.beginPath();
      ctx.arc(x,861,i===tier?46:39,0,TAU);
      kit.fillStroke(i===tier?'#FFE192':'#FFF8DF',1.6);
      const size = [0,.55,.47,.45,.29][i];
      at(x,865);
      ctx.scale(size,size);
      doll(i,'joy');
      ctx.restore();
    }
    ctx.restore();
    const stamp = s(8.35,8.59), w = 82*(1.75-.75*stamp);
    pic('seal',439,770,w,w,-.23,stamp);
  }
  label(progress+'轻触跳过',270,928,16,light && day<.4?milk:ink);
  ctx.restore();
}
