import type { ValidatedContent } from '../../src/lib/content-integrity.ts';

export const searchCorpusContent: ValidatedContent = {
  paths: [
    {
      id: 'path:career-track',
      slug: 'career-track',
      kind: 'career',
      title: '后端职业方向',
      summary: '按职业目标组织的学习路径。',
      order: 1,
    },
    {
      id: 'path:topic-track',
      slug: 'topic-track',
      kind: 'topic',
      title: '前端技术专题',
      summary: '围绕前端技术组织的学习路径。',
      order: 2,
    },
  ],
  stages: [
    {
      id: 'stage:topic-foundations',
      slug: 'topic-foundations',
      pathId: 'path:topic-track',
      title: '专题基础',
      goal: '学习专题基础知识。',
      order: 1,
    },
  ],
  modules: [
    {
      id: 'module:topic-module',
      slug: 'topic-module',
      pathId: 'path:topic-track',
      stageId: 'stage:topic-foundations',
      title: '专题模块',
      summary: '专题学习模块简介。',
      order: 1,
    },
  ],
  points: [
    {
      id: 'point:shared',
      slug: 'shared',
      title: '复用知识点',
      summary: '可复用的学习知识点，同时出现在职业方向与技术专题。',
      difficulty: '入门',
      prerequisites: [],
      related: [],
    },
    {
      id: 'point:career-specialist',
      slug: 'career-specialist',
      title: '职业方向专属知识点',
      summary: '只在职业方向中出现的进阶学习知识点。',
      difficulty: '进阶',
      prerequisites: [],
      related: [],
    },
  ],
  placements: [
    {
      pathId: 'path:career-track',
      pointId: 'point:shared',
      order: 1,
      priority: '必学',
    },
    {
      pathId: 'path:career-track',
      pointId: 'point:career-specialist',
      order: 2,
      priority: '拓展',
    },
    {
      pathId: 'path:topic-track',
      stageId: 'stage:topic-foundations',
      moduleId: 'module:topic-module',
      pointId: 'point:shared',
      order: 1,
      priority: '必学',
    },
  ],
  resources: [
    {
      id: 'resource:via-career-path',
      title: '直接关联路径的资源',
      type: '官方文档',
      url: 'https://example.com/career-path',
      summary: '测试直接关联学习路径。',
      tags: ['路径'],
      targets: ['path:career-track'],
    },
    {
      id: 'resource:via-topic-stage',
      title: '关联阶段的资源',
      type: '官方文档',
      url: 'https://example.com/topic-stage',
      summary: '关联学习阶段的资源。',
      tags: ['阶段'],
      targets: ['stage:topic-foundations'],
    },
    {
      id: 'resource:via-topic-module',
      title: '关联模块的资源',
      type: '官方文档',
      url: 'https://example.com/topic-module',
      summary: '关联学习模块的资源。',
      tags: ['模块'],
      targets: ['module:topic-module'],
    },
    {
      id: 'resource:via-shared-point',
      title: '间接关联复用知识点的资源',
      type: '技术书籍',
      url: 'https://example.com/shared-point',
      summary: '关联复用学习知识点的资源，继承其出现过的全部路径类型。',
      tags: ['复用'],
      targets: ['point:shared'],
    },
  ],
};

export const searchCorpusPointBodies: ReadonlyMap<string, string> = new Map([
  ['point:shared', '知识点正文'],
  ['point:career-specialist', '进阶知识点正文'],
]);
