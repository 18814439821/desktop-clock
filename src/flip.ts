/**
 * 翻页数字：把 "12:34" 这样的字符串渲染成逐位翻页的数字组。
 *
 * 结构（每位一个 .flip，冒号等非数字是普通 .cell）：
 *   .flip
 *     ├ .b-top  静态上半，翻页瞬间就换成新值（此刻还被翻身的上半叶盖着）
 *     ├ .b-bot  静态下半，等下半叶翻上来盖住后才换新值，否则会提前露馅
 *     ├ .f-top  翻叶·上半，持旧值，绕中缝 rotateX(0 → -90) 向下翻走
 *     └ .f-bot  翻叶·下半，持新值，绕中缝 rotateX(90 → 0) 翻上来
 *
 * 用 Web Animations API 而不是切 CSS class：结束时机由 onfinish 给出，
 * 两段动画严格接续，不需要定时器去猜；中途被打断还能 cancel 干净。
 *
 * 只有变化的位会翻；秒 → 分 → 时的进位用级联延迟表达「连带感」。
 */

interface FlipCell {
  kind: "flip";
  root: HTMLElement;
  topStatic: HTMLElement;
  bottomStatic: HTMLElement;
  topFlap: HTMLElement;
  bottomFlap: HTMLElement;
  /** 已经渲染出去的值：下次翻页时的「旧值」 */
  value: string;
}

interface PlainCell {
  kind: "plain";
  root: HTMLElement;
  value: string;
}

type Cell = FlipCell | PlainCell;

const TOP_MS = 150;
const BOTTOM_MS = 150;
/** 进位级联：最右侧先翻，每往左一位多等这么多毫秒 */
export const CASCADE_MS = 70;

const writeText = (element: HTMLElement, value: string): void => {
  const target = element.firstElementChild as HTMLElement | null;
  if (target) target.textContent = value;
};

/**
 * 卡片几何按字体实测，不写死。
 *
 * 字体的 ascent + descent 通常大于 1em，字形在 1em 行盒里是偏下坐的
 * （Segoe UI 实测数字墨迹占 0.19em–0.93em，中心在 56%）。写死「中缝 50%」
 * 会让缝压在数字腰线以上、上留白比下留白多一大截，放大后特别明显。
 * 这里用 canvas 量一次墨迹范围，把卡片裁到刚好包住数字，中缝落在墨迹中线。
 */
interface FlipMetrics {
  /** 卡片上沿相对行盒上沿的偏移（em，可为负） */
  top: number;
  /** 卡片高度（em） */
  height: number;
  /** 中缝位置：相对卡片上沿（em） */
  split: number;
}

const FALLBACK_METRICS: FlipMetrics = { top: 0, height: 1, split: 0.5 };
/** 数字与卡片上下边之间的留白（em），两侧一致 */
const CARD_PAD = 0.09;

const measureFlip = (sample: HTMLElement): FlipMetrics => {
  const style = getComputedStyle(sample);
  const size = parseFloat(style.fontSize);
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx || !Number.isFinite(size) || size <= 0) return FALLBACK_METRICS;

  ctx.font = `${style.fontWeight} ${size}px ${style.fontFamily}`;
  const metrics = ctx.measureText("0123456789");
  const ascent = metrics.fontBoundingBoxAscent;
  const descent = metrics.fontBoundingBoxDescent;
  if (!Number.isFinite(ascent) || !Number.isFinite(descent)) return FALLBACK_METRICS;

  // line-height: 1em 时的半行距（多为负数）+ ascent = 基线在行盒里的位置
  const baseline = (size - (ascent + descent)) / 2 + ascent;
  const inkTop = (baseline - metrics.actualBoundingBoxAscent) / size;
  const inkBottom = (baseline + metrics.actualBoundingBoxDescent) / size;
  const height = inkBottom - inkTop + CARD_PAD * 2;
  if (!Number.isFinite(height) || height < 0.5 || height > 1.6) return FALLBACK_METRICS;

  return {
    // 卡片上沿要比墨迹再往上 CARD_PAD，所以字相对卡片是往上顶的
    top: CARD_PAD - inkTop,
    height,
    split: (inkTop + inkBottom) / 2 - (inkTop - CARD_PAD),
  };
};

const buildFlipCell = (value: string): FlipCell => {
  const root = document.createElement("span");
  root.className = "flip";
  root.innerHTML = `
    <span class="box b-top"><i>${value}</i></span>
    <span class="box b-bot"><i>${value}</i></span>
    <span class="box flap f-top"><i>${value}</i></span>
    <span class="box flap f-bot"><i>${value}</i></span>
  `;
  return {
    kind: "flip",
    root,
    topStatic: root.children[0] as HTMLElement,
    bottomStatic: root.children[1] as HTMLElement,
    topFlap: root.children[2] as HTMLElement,
    bottomFlap: root.children[3] as HTMLElement,
    value,
  };
};

const buildPlainCell = (value: string): PlainCell => {
  const root = document.createElement("span");
  root.className = "cell";
  root.innerHTML = `<i>${value}</i>`;
  return { kind: "plain", root, value };
};

/** 把两片翻叶收起来：cancel 会连带丢掉 fill，元素回到样式表里的静止态 */
const hideFlaps = (cell: FlipCell): void => {
  for (const flap of [cell.topFlap, cell.bottomFlap]) {
    for (const animation of flap.getAnimations()) animation.cancel();
    flap.style.visibility = "hidden";
  }
};

/** 不翻页时的落字：两层静态一起改，翻叶藏好 */
const paintCell = (cell: FlipCell, value: string): void => {
  hideFlaps(cell);
  writeText(cell.topStatic, value);
  writeText(cell.bottomStatic, value);
  cell.value = value;
};

const flipCell = (cell: FlipCell, next: string, delay: number): void => {
  const previous = cell.value;
  cell.value = next;

  // 上一轮还没翻完就又到点了（切设置、系统卡顿都可能）：先收尾再重来，
  // 否则两段动画叠在同一片叶子上，中缝会出现半张脸
  hideFlaps(cell);

  // 上半：静态层立刻换新值（此刻仍被上半叶盖住），上半叶持旧值翻走
  writeText(cell.topStatic, next);
  writeText(cell.bottomStatic, previous);
  writeText(cell.topFlap, previous);
  writeText(cell.bottomFlap, next);

  cell.topFlap.style.visibility = "visible";
  const top = cell.topFlap.animate(
    [{ transform: "rotateX(0deg)" }, { transform: "rotateX(-90deg)" }],
    { duration: TOP_MS, delay, easing: "cubic-bezier(.55,.06,.45,.94)", fill: "both" },
  );

  top.onfinish = () => {
    cell.topFlap.style.visibility = "hidden";
    // 留 fill:both 的动画不下场会一直被算作「活跃动画」，每秒都积一份
    for (const animation of cell.topFlap.getAnimations()) animation.cancel();

    cell.bottomFlap.style.visibility = "visible";
    const bottom = cell.bottomFlap.animate(
      [{ transform: "rotateX(90deg)" }, { transform: "rotateX(0deg)" }],
      { duration: BOTTOM_MS, easing: "cubic-bezier(.3,.6,.3,1)", fill: "both" },
    );
    bottom.onfinish = () => {
      // 下半叶盖住了才换静态下半，然后收起叶子；顺序反了会闪一帧旧值
      writeText(cell.bottomStatic, next);
      cell.bottomFlap.style.visibility = "hidden";
      for (const animation of cell.bottomFlap.getAnimations()) animation.cancel();
    };
  };
};

export class DigitStrip {
  private cells: Cell[] = [];
  private text = "";

  constructor(private readonly root: HTMLElement) {
    const metrics = measureFlip(root);
    root.style.setProperty("--flip-h", `${metrics.height.toFixed(4)}em`);
    root.style.setProperty("--flip-top", `${metrics.top.toFixed(4)}em`);
    root.style.setProperty("--flip-split", `${metrics.split.toFixed(4)}em`);
  }

  /**
   * @param baseDelay 整条进位链的起始延迟：秒位传 0，时:分传 2 × CASCADE_MS，
   *   让「秒翻完 → 分再翻」读起来是连带的，而不是整块一起闪
   */
  set(text: string, animate: boolean, baseDelay = 0): void {
    if (text === this.text) return;

    // 位数变了（12 小时制 9:41 ↔ 10:05、首次填充）没法逐位翻，只能重建
    if (text.length !== this.text.length) {
      this.rebuild(text);
      return;
    }

    if (!animate) {
      this.paint(text);
      return;
    }

    // 从右往左扫：最右侧先翻，越靠左（进位）越晚
    let delay = baseDelay;
    for (let i = text.length - 1; i >= 0; i -= 1) {
      if (text[i] === this.text[i]) continue;
      const cell = this.cells[i];
      if (cell.kind === "flip") {
        flipCell(cell, text[i], delay);
        delay += CASCADE_MS;
      } else {
        writeText(cell.root, text[i]);
        cell.value = text[i];
      }
    }
    this.text = text;
  }

  /** 动画关掉时原地改字，不重建 DOM，免得每秒都换一批节点 */
  private paint(text: string): void {
    for (let i = 0; i < text.length; i += 1) {
      const cell = this.cells[i];
      if (cell.kind === "flip") {
        paintCell(cell, text[i]);
      } else if (cell.value !== text[i]) {
        writeText(cell.root, text[i]);
        cell.value = text[i];
      }
    }
    this.text = text;
  }

  private rebuild(text: string): void {
    this.root.replaceChildren();
    this.cells = [];
    for (const ch of text) {
      const cell = /\d/.test(ch) ? buildFlipCell(ch) : buildPlainCell(ch);
      this.cells.push(cell);
      this.root.appendChild(cell.root);
    }
    this.text = text;
  }
}
