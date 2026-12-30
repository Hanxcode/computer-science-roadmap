export const PATH_KINDS = ['career', 'topic', 'fundamental'] as const;

export type PathKind = (typeof PATH_KINDS)[number];

export const PATH_KIND_DETAILS = {
  career: {
    segment: 'careers',
    label: '职业方向',
    description: '按岗位目标组织的学习路径，帮助学习者了解完整的能力范围。',
  },
  topic: {
    segment: 'topics',
    label: '技术专题',
    description: '围绕语言、框架、工具或技术组织的专题学习路径。',
  },
  fundamental: {
    segment: 'fundamentals',
    label: '计算机基础',
    description: '围绕计算机专业基础课程和核心知识组织的学习路径。',
  },
} as const satisfies Record<PathKind, { segment: string; label: string; description: string }>;
