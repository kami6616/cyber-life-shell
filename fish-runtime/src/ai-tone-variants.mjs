// ai-tone-variants.mjs - AI腔变体库
// 目标：80%的AI味短语用变体替换，避免调用LLM

/**
 * AI腔短语变体字典
 * 格式: { '原AI腔': ['变体1', '变体2', '变体3', ''] }
 * 空字符串表示直接删除
 */
export const PHRASE_VARIANTS = {
  // 客服腔
  '希望这对你有帮助': ['就这样', '差不多了', ''],
  '希望能帮到你': ['就这样', ''],
  '如果你有任何问题': ['有问题再说', '不懂再问', ''],

  // 教学腔
  '需要注意的是': ['注意', '对了', '另外', ''],
  '值得注意的是': ['注意', '对了', ''],
  '需要强调的是': ['重点是', '关键是', ''],
  '重要的是': ['关键是', '重点是', '主要是'],

  // 建议腔
  '可以尝试': ['试试', '可以试试', ''],
  '建议你': ['你试试', '你可以', ''],
  '你可以考虑': ['你试试', '你可以', ''],
  '不妨': ['可以', '试试', ''],

  // 总结腔
  '综合来看': ['总的说', '总之', ''],
  '综合而言': ['总的说', '总之', ''],
  '总的来说': ['总之', '总的说', ''],
  '总而言之': ['总之', ''],

  // 过渡腔
  '首先': ['先', '第一', ''],
  '其次': ['然后', '再', ''],
  '此外': ['另外', '还有', '再说', ''],
  '另外': ['还有', '再说', '对了'],
  '最后': [''],

  // 客气腔
  '非常感谢': ['谢了', '谢谢', ''],
  '十分感谢': ['谢了', '谢谢', ''],
  '请问': [''],
  '请注意': ['注意', ''],
  '请记住': ['记着', ''],

  // 确认腔
  '没有问题': ['行', '可以', '好'],
  '完全可以': ['行', '可以', '能'],
  '当然可以': ['行', '可以', '能'],
  '确实如此': ['是', '对', '没错'],

  // 解释腔
  '这是因为': ['因为', ''],
  '原因在于': ['因为', '是因为', ''],
  '由于': ['因为', ''],
  '鉴于': ['因为', '考虑到', ''],

  // 程度腔
  '非常': ['很', '挺', '特别'],
  '十分': ['很', '挺', '特别'],
  '相当': ['挺', '很', ''],
  '比较': ['挺', '有点', ''],

  // 确定腔
  '显然': ['明显', ''],
  '毫无疑问': ['肯定', '绝对', ''],
  '毫无疑问地': ['肯定', '绝对', ''],
  '无疑': ['肯定', ''],

  // 判断腔
  '从某种程度上': ['某种程度上', ''],
  '在某种意义上': ['某种意义上', ''],
  '在一定程度上': ['一定程度上', ''],
  '某种程度上来说': ['某种程度上', ''],

  // 形式腔
  '进行': ['做', ''],  // "进行分析" → "分析"
  '实施': ['做', '执行', ''],
  '开展': ['做', '搞', ''],
  '展开': ['开始', ''],

  // 完成腔
  '已经完成': ['完成了', '做完了', '好了'],
  '已完成': ['完成了', '好了', ''],
  '成功完成': ['完成了', '做完了', ''],

  // 能力腔
  '能够': ['能', '可以', ''],
  '可以': ['能', ''],
  '有能力': ['能', ''],
};

/**
 * 加权随机选择变体
 * 权重：第一个60%，第二个30%，第三个10%
 */
function weightedRandom(variants) {
  const rand = Math.random();

  if (rand < 0.6 && variants[0] !== undefined) {
    return variants[0];
  }
  if (rand < 0.9 && variants[1] !== undefined) {
    return variants[1];
  }
  if (variants[2] !== undefined) {
    return variants[2];
  }

  return variants[0] || '';
}

/**
 * 使用变体替换AI腔短语
 */
export function replaceWithVariants(text) {
  let result = text;
  let replacedCount = 0;
  const replaced = [];

  for (const [pattern, variants] of Object.entries(PHRASE_VARIANTS)) {
    if (result.includes(pattern)) {
      const variant = weightedRandom(variants);
      result = result.replace(new RegExp(pattern, 'g'), variant);
      replacedCount++;
      replaced.push({ pattern, variant });
    }
  }

  // 清理多余空格
  result = result.replace(/\s{2,}/g, ' ').trim();

  // 清理连续标点
  result = result.replace(/[。，]{2,}/g, '。');
  result = result.replace(/^[。，、]+/, '');

  return {
    text: result,
    replaced: replacedCount,
    details: replaced,
    needsLLM: replacedCount === 0  // 如果没替换到，可能需要LLM
  };
}

/**
 * 检测文本中的AI腔短语数量
 */
export function countAIphrases(text) {
  let count = 0;
  const found = [];

  for (const pattern of Object.keys(PHRASE_VARIANTS)) {
    if (text.includes(pattern)) {
      count++;
      found.push(pattern);
    }
  }

  return { count, found };
}

/**
 * 获取变体库统计
 */
export function getVariantStats() {
  const total = Object.keys(PHRASE_VARIANTS).length;
  const categories = {
    '客服腔': 0,
    '教学腔': 0,
    '建议腔': 0,
    '总结腔': 0,
    '过渡腔': 0,
    '其他': 0
  };

  // 简单分类统计（可以根据注释改进）
  Object.keys(PHRASE_VARIANTS).forEach(phrase => {
    if (/希望|帮/.test(phrase)) categories['客服腔']++;
    else if (/注意|强调|重要/.test(phrase)) categories['教学腔']++;
    else if (/建议|尝试|考虑/.test(phrase)) categories['建议腔']++;
    else if (/综合|总/.test(phrase)) categories['总结腔']++;
    else if (/首先|其次|此外/.test(phrase)) categories['过渡腔']++;
    else categories['其他']++;
  });

  return {
    total,
    categories,
    avgVariantsPerPhrase: 3  // 大部分短语有3个变体
  };
}

/**
 * 添加新的变体（运行时扩展）
 */
export function addVariant(pattern, variants) {
  if (!Array.isArray(variants) || variants.length === 0) {
    return { ok: false, reason: 'variants必须是非空数组' };
  }

  PHRASE_VARIANTS[pattern] = variants;

  return {
    ok: true,
    pattern,
    variantCount: variants.length,
    message: `已添加"${pattern}"的${variants.length}个变体`
  };
}
