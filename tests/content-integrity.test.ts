import assert from 'node:assert/strict';
import test from 'node:test';

import { validateContent } from '../src/lib/content-integrity.ts';

const learningPath = {
  id: 'path:java-backend',
  slug: 'java-backend',
  kind: 'career',
  title: 'Java 后端开发',
  summary: '从编程基础到生产实践的 Java 后端学习路径。',
  order: 1,
};

const learningStage = {
  id: 'stage:java-backend-foundations',
  slug: 'foundations',
  pathId: 'path:java-backend',
  title: 'Java 基础与面向对象',
  goal: '建立 Java 编程与面向对象基础。',
  order: 1,
};

const learningModule = {
  id: 'module:java-programming-basics',
  slug: 'java-programming-basics',
  pathId: 'path:java-backend',
  stageId: 'stage:java-backend-foundations',
  title: 'Java 语法与核心类库',
  summary: '掌握语法、异常、集合与泛型。',
  order: 1,
};

const knowledgePoint = {
  id: 'point:java-basics',
  slug: 'java-basics',
  title: 'Java 语言基础',
  summary: '理解 Java 运行模型与基础语法。',
  difficulty: '入门',
  prerequisites: [],
  related: [],
};

const attachment = {
  id: 'attachment:java-diagram',
  filename: '运行 模型.png',
  path: 'public/attachments/java-diagram.png',
  mimeType: 'image/png',
  size: 68,
};

const pathPlacement = {
  pathId: 'path:java-backend',
  stageId: 'stage:java-backend-foundations',
  moduleId: 'module:java-programming-basics',
  pointId: 'point:java-basics',
  order: 1,
  priority: '必学',
};

const learningResource = {
  id: 'resource:oracle-java-tutorial',
  title: 'The Java Tutorials',
  type: '官方文档',
  url: 'https://docs.oracle.com/javase/tutorial/',
  summary: 'Oracle 官方 Java 教程，覆盖语言基础、集合、泛型与并发。',
  tags: ['Java', '入门', '官方文档'],
  language: '英文',
  targets: [
    'path:java-backend',
    'stage:java-backend-foundations',
    'module:java-programming-basics',
    'point:java-basics',
  ],
};

test('accepts unified paths, stages, and modules with optional ownership levels', () => {
  const result = validateContent({
    paths: [
      { source: 'paths/java-backend.json', data: learningPath },
      {
        source: 'paths/direct-module.json',
        data: {
          ...learningPath,
          id: 'path:direct-module',
          slug: 'direct-module',
          kind: 'topic',
          title: '直接模块示例',
        },
      },
      {
        source: 'paths/empty-path.json',
        data: {
          ...learningPath,
          id: 'path:empty-path',
          slug: 'empty-path',
          kind: 'fundamental',
          title: '可选层级示例',
        },
      },
    ],
    stages: [{ source: 'stages/foundations.json', data: learningStage }],
    modules: [
      { source: 'modules/java-programming-basics.json', data: learningModule },
      {
        source: 'modules/direct-module.json',
        data: {
          ...learningModule,
          id: 'module:direct-module',
          slug: 'direct-module',
          pathId: 'path:direct-module',
          stageId: undefined,
          title: '直接归属学习路径的模块',
        },
      },
    ],
    points: [],
    placements: [],
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.diagnostics, []);
});

test('reports invalid entity fields through the shared schema', () => {
  const result = validateContent({
    paths: [
      {
        source: 'paths/invalid-schema.json',
        data: { ...learningPath, kind: 'course', order: 'first' },
      },
    ],
    stages: [],
    modules: [],
    points: [],
    placements: [],
  });

  assert.equal(result.ok, false);
  assert.ok(result.diagnostics.some((diagnostic) => diagnostic.code === 'SCHEMA_INVALID'));
  assert.ok(result.diagnostics.some((diagnostic) => diagnostic.field === 'kind'));
  assert.ok(result.diagnostics.some((diagnostic) => diagnostic.field === 'order'));
});

test('reports illegal and duplicate typed entity IDs', () => {
  const result = validateContent({
    paths: [
      { source: 'paths/java-backend.json', data: learningPath },
      {
        source: 'paths/invalid-id.json',
        data: { ...learningPath, id: 'path:Java_Backend', slug: 'invalid-id' },
      },
    ],
    stages: [],
    modules: [
      { source: 'modules/one.json', data: learningModule },
      {
        source: 'modules/duplicate.json',
        data: { ...learningModule, slug: 'duplicate-module', title: '重复模块' },
      },
    ],
    points: [],
    placements: [],
  });

  assert.equal(result.ok, false);
  assert.ok(
    result.diagnostics.some(
      (diagnostic) =>
        diagnostic.code === 'ID_INVALID' &&
        diagnostic.entityId === 'path:Java_Backend' &&
        diagnostic.source === 'paths/invalid-id.json',
    ),
  );
  assert.ok(
    result.diagnostics.some(
      (diagnostic) =>
        diagnostic.code === 'ID_DUPLICATE' &&
        diagnostic.entityId === 'module:java-programming-basics' &&
        diagnostic.source === 'modules/duplicate.json',
    ),
  );
});

test('reports duplicate IDs across entity collections', () => {
  const result = validateContent({
    paths: [{ source: 'paths/java-backend.json', data: learningPath }],
    stages: [
      {
        source: 'stages/duplicate-path-id.json',
        data: {
          ...learningStage,
          id: learningPath.id,
          slug: 'duplicate-path-id',
        },
      },
    ],
    modules: [],
    points: [],
    placements: [],
  });

  assert.ok(
    result.diagnostics.some(
      (diagnostic) =>
        diagnostic.code === 'ID_DUPLICATE' &&
        diagnostic.entityId === learningPath.id &&
        diagnostic.source === 'stages/duplicate-path-id.json',
    ),
  );
});

test('reports invalid and duplicate URL slugs within the same route scope', () => {
  const result = validateContent({
    paths: [
      { source: 'paths/java-backend.json', data: learningPath },
      {
        source: 'paths/invalid-slug.json',
        data: {
          ...learningPath,
          id: 'path:invalid-slug',
          slug: 'Invalid_Slug',
          title: '非法 slug',
        },
      },
      {
        source: 'paths/duplicate-slug.json',
        data: {
          ...learningPath,
          id: 'path:duplicate-slug',
          title: '重复 slug',
        },
      },
    ],
    stages: [],
    modules: [],
    points: [],
    placements: [],
  });

  assert.ok(
    result.diagnostics.some(
      (diagnostic) =>
        diagnostic.code === 'SLUG_INVALID' &&
        diagnostic.entityId === 'path:invalid-slug' &&
        diagnostic.field === 'slug',
    ),
  );
  assert.ok(
    result.diagnostics.some(
      (diagnostic) =>
        diagnostic.code === 'SLUG_DUPLICATE' &&
        diagnostic.entityId === 'path:duplicate-slug' &&
        diagnostic.field === 'slug',
    ),
  );
});

test('reports dangling ownership and stage/module path conflicts', () => {
  const secondPath = {
    ...learningPath,
    id: 'path:data-platform',
    slug: 'data-platform',
    title: '数据平台',
  };
  const secondStage = {
    ...learningStage,
    id: 'stage:data-platform-foundations',
    slug: 'foundations',
    pathId: 'path:data-platform',
    title: '数据平台基础',
  };

  const result = validateContent({
    paths: [
      { source: 'paths/java-backend.json', data: learningPath },
      { source: 'paths/data-platform.json', data: secondPath },
    ],
    stages: [
      { source: 'stages/data-platform-foundations.json', data: secondStage },
      {
        source: 'stages/missing-path.json',
        data: {
          ...learningStage,
          id: 'stage:missing-path',
          slug: 'missing-path',
          pathId: 'path:missing',
        },
      },
    ],
    modules: [
      {
        source: 'modules/missing-path.json',
        data: {
          ...learningModule,
          id: 'module:missing-path',
          slug: 'missing-path',
          pathId: 'path:missing',
          stageId: undefined,
        },
      },
      {
        source: 'modules/missing-stage.json',
        data: {
          ...learningModule,
          id: 'module:missing-stage',
          slug: 'missing-stage',
          stageId: 'stage:missing',
        },
      },
      {
        source: 'modules/conflicting-stage.json',
        data: {
          ...learningModule,
          id: 'module:conflicting-stage',
          slug: 'conflicting-stage',
          stageId: secondStage.id,
        },
      },
    ],
    points: [],
    placements: [],
  });

  assert.equal(result.ok, false);
  assert.ok(
    result.diagnostics.some(
      (diagnostic) =>
        diagnostic.code === 'OWNER_DANGLING' &&
        diagnostic.entityId === 'stage:missing-path' &&
        diagnostic.relatedId === 'path:missing',
    ),
  );
  assert.ok(
    result.diagnostics.some(
      (diagnostic) =>
        diagnostic.code === 'OWNER_DANGLING' &&
        diagnostic.entityId === 'module:missing-path' &&
        diagnostic.relatedId === 'path:missing',
    ),
  );
  assert.ok(
    result.diagnostics.some(
      (diagnostic) =>
        diagnostic.code === 'OWNER_DANGLING' &&
        diagnostic.entityId === 'module:missing-stage' &&
        diagnostic.relatedId === 'stage:missing',
    ),
  );
  assert.ok(
    result.diagnostics.some(
      (diagnostic) =>
        diagnostic.code === 'OWNERSHIP_CONFLICT' &&
        diagnostic.entityId === 'module:conflicting-stage' &&
        diagnostic.relatedId === secondStage.id,
    ),
  );
});

test('accepts reusable knowledge points across paths with optional placement levels and valid relations', () => {
  const secondPath = {
    ...learningPath,
    id: 'path:data-platform',
    slug: 'data-platform',
    kind: 'topic',
    title: '数据平台',
  };
  const secondModule = {
    ...learningModule,
    id: 'module:data-platform-direct',
    slug: 'data-platform-direct',
    pathId: secondPath.id,
    stageId: undefined,
    title: '数据平台直接模块',
  };
  const javaBasics = {
    ...knowledgePoint,
    related: ['point:oop-design'],
  };
  const oopDesign = {
    ...knowledgePoint,
    id: 'point:oop-design',
    slug: 'oop-design',
    title: '面向对象与接口设计',
    prerequisites: ['point:java-basics'],
  };
  const javaConcurrency = {
    ...knowledgePoint,
    id: 'point:java-concurrency',
    slug: 'java-concurrency',
    title: 'Java 并发与线程池',
    difficulty: '进阶',
    prerequisites: ['point:oop-design'],
    related: ['point:spring-ioc'],
  };
  const springIoc = {
    ...knowledgePoint,
    id: 'point:spring-ioc',
    slug: 'spring-ioc',
    title: 'Spring IoC 与依赖注入',
    difficulty: '进阶',
    prerequisites: ['point:oop-design'],
  };

  const result = validateContent({
    paths: [
      { source: 'paths/java-backend.json', data: learningPath },
      { source: 'paths/data-platform.json', data: secondPath },
    ],
    stages: [{ source: 'stages/foundations.json', data: learningStage }],
    modules: [
      { source: 'modules/java-programming-basics.json', data: learningModule },
      { source: 'modules/data-platform-direct.json', data: secondModule },
    ],
    points: [
      { source: 'points/java-basics.md', data: javaBasics },
      { source: 'points/oop-design.md', data: oopDesign },
      { source: 'points/java-concurrency.md', data: javaConcurrency },
      { source: 'points/spring-ioc.md', data: springIoc },
    ],
    placements: [
      { source: 'placements/java-basics.json', data: pathPlacement },
      {
        source: 'placements/oop-design.json',
        data: {
          ...pathPlacement,
          pointId: 'point:oop-design',
          order: 2,
          priority: '选学',
        },
      },
      {
        source: 'placements/data-platform-java-basics.json',
        data: {
          pathId: secondPath.id,
          pointId: 'point:java-basics',
          order: 1,
          priority: '拓展',
        },
      },
      {
        source: 'placements/data-platform-oop-design.json',
        data: {
          pathId: secondPath.id,
          moduleId: secondModule.id,
          pointId: 'point:oop-design',
          order: 2,
          priority: '必学',
        },
      },
    ],
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.diagnostics, []);
  assert.equal(result.entities.points.length, 4);
  assert.equal(result.entities.placements.length, 4);
  assert.equal(
    result.entities.placements.filter((placement) => placement.pointId === 'point:java-basics')
      .length,
    2,
  );
});

test('reports invalid point schema fields, IDs, and global slugs', () => {
  const result = validateContent({
    paths: [],
    stages: [],
    modules: [],
    points: [
      {
        source: 'points/invalid-schema.md',
        data: {
          ...knowledgePoint,
          id: 'point:invalid-schema',
          slug: 'invalid-schema',
          difficulty: '专家',
        },
      },
      {
        source: 'points/invalid-id.md',
        data: {
          ...knowledgePoint,
          id: 'point:Java_Basics',
          slug: 'invalid-id',
        },
      },
      {
        source: 'points/java-basics.md',
        data: knowledgePoint,
      },
      {
        source: 'points/duplicate.md',
        data: { ...knowledgePoint, slug: 'duplicate-point', title: '重复知识点' },
      },
      {
        source: 'points/duplicate-slug.md',
        data: {
          ...knowledgePoint,
          id: 'point:duplicate-slug',
          title: '重复知识点 slug',
        },
      },
      {
        source: 'points/invalid-slug.md',
        data: {
          ...knowledgePoint,
          id: 'point:invalid-slug',
          slug: 'Invalid_Slug',
          title: '非法知识点 slug',
        },
      },
    ],
    placements: [
      {
        source: 'placements/invalid-schema.json',
        data: { ...pathPlacement, priority: '重要', order: 0 },
      },
    ],
  });

  assert.equal(result.ok, false);
  assert.ok(
    result.diagnostics.some(
      (diagnostic) =>
        diagnostic.code === 'SCHEMA_INVALID' &&
        diagnostic.field === 'difficulty' &&
        diagnostic.source === 'points/invalid-schema.md',
    ),
  );
  assert.ok(
    result.diagnostics.some(
      (diagnostic) =>
        diagnostic.code === 'SCHEMA_INVALID' &&
        diagnostic.field === 'priority' &&
        diagnostic.source === 'placements/invalid-schema.json',
    ),
  );
  assert.ok(
    result.diagnostics.some(
      (diagnostic) =>
        diagnostic.code === 'SCHEMA_INVALID' &&
        diagnostic.field === 'order' &&
        diagnostic.source === 'placements/invalid-schema.json',
    ),
  );
  assert.ok(
    result.diagnostics.some(
      (diagnostic) =>
        diagnostic.code === 'ID_INVALID' &&
        diagnostic.entityId === 'point:Java_Basics' &&
        diagnostic.source === 'points/invalid-id.md',
    ),
  );
  assert.ok(
    result.diagnostics.some(
      (diagnostic) =>
        diagnostic.code === 'ID_DUPLICATE' &&
        diagnostic.entityId === 'point:java-basics' &&
        diagnostic.source === 'points/duplicate.md',
    ),
  );
  assert.ok(
    result.diagnostics.some(
      (diagnostic) =>
        diagnostic.code === 'SLUG_INVALID' &&
        diagnostic.entityId === 'point:invalid-slug' &&
        diagnostic.field === 'slug',
    ),
  );
  assert.ok(
    result.diagnostics.some(
      (diagnostic) =>
        diagnostic.code === 'SLUG_DUPLICATE' &&
        diagnostic.entityId === 'point:duplicate-slug' &&
        diagnostic.field === 'slug',
    ),
  );
});

test('reports dangling references in placements and knowledge relations', () => {
  const result = validateContent({
    paths: [{ source: 'paths/java-backend.json', data: learningPath }],
    stages: [{ source: 'stages/foundations.json', data: learningStage }],
    modules: [{ source: 'modules/java-programming-basics.json', data: learningModule }],
    points: [
      {
        source: 'points/broken-relations.md',
        data: {
          ...knowledgePoint,
          id: 'point:broken-relations',
          slug: 'broken-relations',
          prerequisites: ['point:missing-prerequisite'],
          related: ['point:missing-related'],
        },
      },
    ],
    placements: [
      {
        source: 'placements/missing-path.json',
        data: { ...pathPlacement, pathId: 'path:missing' },
      },
      {
        source: 'placements/missing-stage.json',
        data: { ...pathPlacement, stageId: 'stage:missing' },
      },
      {
        source: 'placements/missing-module.json',
        data: { ...pathPlacement, moduleId: 'module:missing' },
      },
      {
        source: 'placements/missing-point.json',
        data: { ...pathPlacement, pointId: 'point:missing' },
      },
    ],
  });

  assert.equal(result.ok, false);
  assert.ok(
    result.diagnostics.some(
      (diagnostic) =>
        diagnostic.code === 'OWNER_DANGLING' &&
        diagnostic.source === 'placements/missing-path.json' &&
        diagnostic.field === 'pathId' &&
        diagnostic.relatedId === 'path:missing',
    ),
  );
  assert.ok(
    result.diagnostics.some(
      (diagnostic) =>
        diagnostic.code === 'OWNER_DANGLING' &&
        diagnostic.source === 'placements/missing-stage.json' &&
        diagnostic.field === 'stageId' &&
        diagnostic.relatedId === 'stage:missing',
    ),
  );
  assert.ok(
    result.diagnostics.some(
      (diagnostic) =>
        diagnostic.code === 'OWNER_DANGLING' &&
        diagnostic.source === 'placements/missing-module.json' &&
        diagnostic.field === 'moduleId' &&
        diagnostic.relatedId === 'module:missing',
    ),
  );
  assert.ok(
    result.diagnostics.some(
      (diagnostic) =>
        diagnostic.code === 'REFERENCE_DANGLING' &&
        diagnostic.source === 'placements/missing-point.json' &&
        diagnostic.field === 'pointId' &&
        diagnostic.relatedId === 'point:missing',
    ),
  );
  assert.ok(
    result.diagnostics.some(
      (diagnostic) =>
        diagnostic.code === 'REFERENCE_DANGLING' &&
        diagnostic.entityId === 'point:broken-relations' &&
        diagnostic.field === 'prerequisites' &&
        diagnostic.relatedId === 'point:missing-prerequisite',
    ),
  );
  assert.ok(
    result.diagnostics.some(
      (diagnostic) =>
        diagnostic.code === 'REFERENCE_DANGLING' &&
        diagnostic.entityId === 'point:broken-relations' &&
        diagnostic.field === 'related' &&
        diagnostic.relatedId === 'point:missing-related',
    ),
  );
});

test('reports placement ownership conflicts and duplicate path occurrences', () => {
  const secondPath = {
    ...learningPath,
    id: 'path:data-platform',
    slug: 'data-platform',
    kind: 'topic',
    title: '数据平台',
  };
  const secondStage = {
    ...learningStage,
    id: 'stage:data-platform-core',
    slug: 'core',
    pathId: secondPath.id,
    title: '数据平台核心',
  };
  const secondModule = {
    ...learningModule,
    id: 'module:data-platform-core',
    slug: 'core',
    pathId: secondPath.id,
    stageId: secondStage.id,
    title: '数据平台核心模块',
  };
  const javaSecondStage = {
    ...learningStage,
    id: 'stage:java-backend-web',
    slug: 'web',
    title: 'Java Web 阶段',
    order: 2,
  };
  const javaSecondModule = {
    ...learningModule,
    id: 'module:java-web',
    slug: 'java-web',
    stageId: javaSecondStage.id,
    title: 'Java Web 模块',
    order: 2,
  };

  const result = validateContent({
    paths: [
      { source: 'paths/java-backend.json', data: learningPath },
      { source: 'paths/data-platform.json', data: secondPath },
    ],
    stages: [
      { source: 'stages/foundations.json', data: learningStage },
      { source: 'stages/java-web.json', data: javaSecondStage },
      { source: 'stages/data-platform-core.json', data: secondStage },
    ],
    modules: [
      { source: 'modules/java-programming-basics.json', data: learningModule },
      { source: 'modules/java-web.json', data: javaSecondModule },
      { source: 'modules/data-platform-core.json', data: secondModule },
    ],
    points: [
      { source: 'points/java-basics.md', data: knowledgePoint },
      {
        source: 'points/sql-basics.md',
        data: {
          ...knowledgePoint,
          id: 'point:sql-basics',
          slug: 'sql-basics',
          title: 'SQL 查询基础',
        },
      },
      {
        source: 'points/stage-module-placeholder.md',
        data: {
          ...knowledgePoint,
          id: 'point:stage-module-placeholder',
          slug: 'stage-module-placeholder',
          title: '省略阶段的模块知识点',
        },
      },
    ],
    placements: [
      { source: 'placements/valid.json', data: pathPlacement },
      {
        source: 'placements/duplicate.json',
        data: {
          ...pathPlacement,
          stageId: undefined,
          moduleId: undefined,
          order: 2,
          priority: '选学',
        },
      },
      {
        source: 'placements/foreign-stage.json',
        data: { ...pathPlacement, pointId: 'point:sql-basics', stageId: secondStage.id, moduleId: undefined },
      },
      {
        source: 'placements/foreign-module.json',
        data: { ...pathPlacement, stageId: secondStage.id, moduleId: secondModule.id },
      },
      {
        source: 'placements/mismatched-stage-module.json',
        data: {
          ...pathPlacement,
          pointId: 'point:sql-basics',
          stageId: learningStage.id,
          moduleId: javaSecondModule.id,
        },
      },
      {
        source: 'placements/staged-module-without-stage.json',
        data: {
          ...pathPlacement,
          pointId: 'point:stage-module-placeholder',
          stageId: undefined,
          order: 3,
        },
      },
    ],
  });

  assert.equal(result.ok, false);
  assert.ok(
    result.diagnostics.some(
      (diagnostic) =>
        diagnostic.code === 'PLACEMENT_DUPLICATE' &&
        diagnostic.source === 'placements/duplicate.json' &&
        diagnostic.entityId === 'point:java-basics',
    ),
  );
  assert.ok(
    result.diagnostics.some(
      (diagnostic) =>
        diagnostic.code === 'OWNERSHIP_CONFLICT' &&
        diagnostic.source === 'placements/foreign-stage.json' &&
        diagnostic.field === 'stageId' &&
        diagnostic.relatedId === secondStage.id,
    ),
  );
  assert.ok(
    result.diagnostics.some(
      (diagnostic) =>
        diagnostic.code === 'OWNERSHIP_CONFLICT' &&
        diagnostic.source === 'placements/foreign-module.json' &&
        diagnostic.field === 'moduleId' &&
        diagnostic.relatedId === secondModule.id,
    ),
  );
  assert.ok(
    result.diagnostics.some(
      (diagnostic) =>
        diagnostic.code === 'OWNERSHIP_CONFLICT' &&
        diagnostic.source === 'placements/mismatched-stage-module.json' &&
        diagnostic.field === 'moduleId' &&
        diagnostic.relatedId === javaSecondModule.id,
    ),
  );
  assert.ok(
    !result.diagnostics.some(
      (diagnostic) =>
        diagnostic.source === 'placements/staged-module-without-stage.json',
    ),
  );
});

test('rejects prerequisite self-references, duplicates, and cycles', () => {
  const result = validateContent({
    paths: [],
    stages: [],
    modules: [],
    points: [
      {
        source: 'points/self.md',
        data: {
          ...knowledgePoint,
          id: 'point:self',
          slug: 'self',
          prerequisites: ['point:self'],
        },
      },
      {
        source: 'points/duplicate-prerequisite.md',
        data: {
          ...knowledgePoint,
          id: 'point:duplicate-prerequisite',
          slug: 'duplicate-prerequisite',
          prerequisites: ['point:java-basics', 'point:java-basics'],
        },
      },
      {
        source: 'points/cycle-a.md',
        data: {
          ...knowledgePoint,
          id: 'point:cycle-a',
          slug: 'cycle-a',
          prerequisites: ['point:cycle-c'],
        },
      },
      {
        source: 'points/cycle-b.md',
        data: {
          ...knowledgePoint,
          id: 'point:cycle-b',
          slug: 'cycle-b',
          prerequisites: ['point:cycle-a'],
        },
      },
      {
        source: 'points/cycle-c.md',
        data: {
          ...knowledgePoint,
          id: 'point:cycle-c',
          slug: 'cycle-c',
          prerequisites: ['point:cycle-b'],
        },
      },
      {
        source: 'points/java-basics.md',
        data: knowledgePoint,
      },
    ],
    placements: [],
  });

  assert.equal(result.ok, false);
  assert.ok(
    result.diagnostics.some(
      (diagnostic) =>
        diagnostic.code === 'PREREQUISITE_SELF' &&
        diagnostic.entityId === 'point:self' &&
        diagnostic.relatedId === 'point:self',
    ),
  );
  assert.ok(
    result.diagnostics.some(
      (diagnostic) =>
        diagnostic.code === 'PREREQUISITE_DUPLICATE' &&
        diagnostic.entityId === 'point:duplicate-prerequisite' &&
        diagnostic.relatedId === 'point:java-basics',
    ),
  );
  assert.ok(
    result.diagnostics.some(
      (diagnostic) =>
        diagnostic.code === 'PREREQUISITE_CYCLE' &&
        diagnostic.entityId === 'point:cycle-a' &&
        diagnostic.message.includes('point:cycle-a') &&
        diagnostic.message.includes('point:cycle-b') &&
        diagnostic.message.includes('point:cycle-c'),
    ),
  );
});

test('rejects related self-references, duplicates, and non-canonical declarations', () => {
  const result = validateContent({
    paths: [],
    stages: [],
    modules: [],
    points: [
      {
        source: 'points/self-related.md',
        data: {
          ...knowledgePoint,
          id: 'point:self-related',
          slug: 'self-related',
          related: ['point:self-related'],
        },
      },
      {
        source: 'points/duplicate-related.md',
        data: {
          ...knowledgePoint,
          id: 'point:duplicate-related',
          slug: 'duplicate-related',
          related: ['point:zulu', 'point:zulu'],
        },
      },
      {
        source: 'points/wrong-direction.md',
        data: {
          ...knowledgePoint,
          id: 'point:zulu',
          slug: 'wrong-direction',
          related: ['point:duplicate-related'],
        },
      },
      {
        source: 'points/both-ends-a.md',
        data: {
          ...knowledgePoint,
          id: 'point:both-ends-a',
          slug: 'both-ends-a',
          related: ['point:both-ends-b'],
        },
      },
      {
        source: 'points/both-ends-b.md',
        data: {
          ...knowledgePoint,
          id: 'point:both-ends-b',
          slug: 'both-ends-b',
          related: ['point:both-ends-a'],
        },
      },
    ],
    placements: [],
  });

  assert.equal(result.ok, false);
  assert.ok(
    result.diagnostics.some(
      (diagnostic) =>
        diagnostic.code === 'RELATED_SELF' &&
        diagnostic.entityId === 'point:self-related' &&
        diagnostic.relatedId === 'point:self-related',
    ),
  );
  assert.ok(
    result.diagnostics.some(
      (diagnostic) =>
        diagnostic.code === 'RELATED_DUPLICATE' &&
        diagnostic.entityId === 'point:duplicate-related' &&
        diagnostic.source === 'points/duplicate-related.md' &&
        diagnostic.relatedId === 'point:zulu',
    ),
  );
  assert.ok(
    result.diagnostics.some(
      (diagnostic) =>
        diagnostic.code === 'RELATED_DIRECTION' &&
        diagnostic.entityId === 'point:zulu' &&
        diagnostic.source === 'points/wrong-direction.md' &&
        diagnostic.relatedId === 'point:duplicate-related',
    ),
  );
  assert.ok(
    result.diagnostics.some(
      (diagnostic) =>
        diagnostic.code === 'RELATED_DIRECTION' &&
        diagnostic.entityId === 'point:both-ends-b' &&
        diagnostic.relatedId === 'point:both-ends-a',
    ),
  );
  assert.ok(
    result.diagnostics.some(
      (diagnostic) =>
        diagnostic.code === 'RELATED_DUPLICATE' &&
        diagnostic.entityId === 'point:both-ends-b' &&
        diagnostic.relatedId === 'point:both-ends-a',
    ),
  );
});

test('resolves attachment IDs to public metadata with the original filename', () => {
  const result = validateContent({
    paths: [],
    stages: [],
    modules: [],
    points: [{
      source: 'points/java-basics.md',
      data: { ...knowledgePoint, attachmentIds: ['attachment:java-diagram'] },
    }],
    placements: [],
    attachments: [{ source: 'attachments/java-diagram.json', data: attachment }],
  });

  assert.deepEqual(result.diagnostics, []);
  assert.deepEqual(result.entities.attachments, [attachment]);
  assert.deepEqual(result.entities.points[0].attachmentIds, ['attachment:java-diagram']);
});

test('reports invalid and duplicate attachment IDs across content collections', () => {
  const result = validateContent({
    paths: [],
    stages: [],
    modules: [],
    points: [{ source: 'points/java-basics.md', data: knowledgePoint }],
    placements: [],
    attachments: [
      { source: 'attachments/diagram.json', data: attachment },
      { source: 'attachments/copy.json', data: { ...attachment, filename: '副本.png' } },
      { source: 'attachments/cross.json', data: { ...attachment, id: knowledgePoint.id } },
      { source: 'attachments/invalid.json', data: { ...attachment, id: 'attachment:Java_Basics' } },
    ],
  });

  assert.equal(result.ok, false);
  for (const [code, source, entityId] of [
    ['ID_DUPLICATE', 'attachments/copy.json', attachment.id],
    ['ID_DUPLICATE', 'attachments/cross.json', knowledgePoint.id],
    ['ID_INVALID', 'attachments/cross.json', knowledgePoint.id],
    ['ID_INVALID', 'attachments/invalid.json', 'attachment:Java_Basics'],
  ]) {
    assert.ok(
      result.diagnostics.some((diagnostic) =>
        diagnostic.code === code && diagnostic.source === source && diagnostic.entityId === entityId,
      ),
      `${code} at ${source}`,
    );
  }
});

test('rejects unsafe or inconsistent public attachment metadata', () => {
  for (const [field, value] of [
    ['filename', '私有/结构图.png'],
    ['filename', 'C:\\资料\\结构图.png'],
    ['filename', '结构图.html'],
    ['filename', '示例\n图.png'],
    ['path', 'public/attachments/../java-diagram.png'],
    ['path', 'public/attachments/another-file.png'],
    ['path', 'public/attachments/java-diagram.txt'],
    ['path', '/private/java-diagram.png'],
    ['mimeType', 'text/plain'],
    ['size', 0],
    ['size', 1.5],
  ] as const) {
    const result = validateContent({
      paths: [],
      stages: [],
      modules: [],
      points: [],
      placements: [],
      attachments: [{
        source: 'attachments/broken.json',
        data: { ...attachment, [field]: value },
      }],
    });
    assert.ok(
      result.diagnostics.some((diagnostic) =>
        diagnostic.code === 'SCHEMA_INVALID' &&
        diagnostic.source === 'attachments/broken.json' &&
        diagnostic.field === field,
      ),
      `expected invalid attachment ${field} for ${value}`,
    );
  }
});

test('reports malformed, duplicate and dangling attachment references on the knowledge point', () => {
  const result = validateContent({
    paths: [],
    stages: [],
    modules: [],
    points: [{
      source: 'points/java-basics.md',
      data: {
        ...knowledgePoint,
        attachmentIds: [
          'point:java-basics', 'attachment:Bad_Id', 'attachment:missing', attachment.id, attachment.id,
        ],
      },
    }],
    placements: [],
    attachments: [{ source: 'attachments/java-diagram.json', data: attachment }],
  });

  assert.equal(result.ok, false);
  for (const [code, relatedId] of [
    ['REFERENCE_INVALID', 'point:java-basics'],
    ['REFERENCE_INVALID', 'attachment:Bad_Id'],
    ['REFERENCE_DANGLING', 'attachment:missing'],
    ['REFERENCE_DUPLICATE', attachment.id],
  ]) {
    assert.ok(
      result.diagnostics.some((diagnostic) =>
        diagnostic.code === code &&
        diagnostic.source === 'points/java-basics.md' &&
        diagnostic.entityId === knowledgePoint.id &&
        diagnostic.field === 'attachmentIds' &&
        diagnostic.relatedId === relatedId,
      ),
      `expected ${code} for ${relatedId}`,
    );
  }
});

test('accepts learning resources targeting any level and reused by multiple entities', () => {
  const sharedResource = {
    ...learningResource,
    id: 'resource:liaoxuefeng-java',
    title: '廖雪峰 Java 教程',
    type: '在线教程',
    url: 'https://www.liaoxuefeng.com/wiki/1252599548343744',
    summary: '面向中文学习者的 Java 语言与后端基础教程。',
    tags: ['Java', '中文'],
    language: '中文',
    targets: ['point:java-basics', 'module:java-programming-basics'],
  };
  const optionalLanguageResource = {
    ...learningResource,
    id: 'resource:spring-guides-rest',
    title: 'Building a RESTful Web Service',
    type: '在线教程',
    url: 'https://spring.io/guides/gs/rest-service/',
    summary: '使用 Spring Boot 构建 REST 接口的官方实操指南。',
    tags: ['Spring Boot', 'REST'],
    targets: ['point:java-basics'],
  };

  const result = validateContent({
    paths: [{ source: 'paths/java-backend.json', data: learningPath }],
    stages: [{ source: 'stages/foundations.json', data: learningStage }],
    modules: [{ source: 'modules/java-programming-basics.json', data: learningModule }],
    points: [{ source: 'points/java-basics.md', data: knowledgePoint }],
    placements: [{ source: 'placements/java-basics.json', data: pathPlacement }],
    resources: [
      { source: 'resources/oracle-java-tutorial.json', data: learningResource },
      { source: 'resources/liaoxuefeng-java.json', data: sharedResource },
      { source: 'resources/spring-guides-rest.json', data: optionalLanguageResource },
    ],
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.diagnostics, []);
  assert.equal(result.entities.resources.length, 3);
  assert.deepEqual(result.entities.resources[0].targets, learningResource.targets);
});

test('reports invalid learning resource fields, IDs, and duplicate IDs', () => {
  const result = validateContent({
    paths: [{ source: 'paths/java-backend.json', data: learningPath }],
    stages: [],
    modules: [],
    points: [],
    placements: [],
    resources: [
      {
        source: 'resources/invalid-schema.json',
        data: {
          ...learningResource,
          id: 'resource:invalid-schema',
          type: '音频课程',
          url: 'javascript:alert(1)',
        },
      },
      {
        source: 'resources/invalid-id.json',
        data: { ...learningResource, id: 'resource:Java_Tutorial' },
      },
      {
        source: 'resources/duplicate.json',
        data: { ...learningResource, id: 'resource:shared-id', title: '重复资源' },
      },
      {
        source: 'resources/duplicate-second.json',
        data: { ...learningResource, id: 'resource:shared-id', title: '第二份重复资源' },
      },
      {
        source: 'resources/cross-collection-duplicate.json',
        data: { ...learningResource, id: learningPath.id },
      },
    ],
  });

  assert.equal(result.ok, false);
  assert.ok(
    result.diagnostics.some(
      (diagnostic) =>
        diagnostic.code === 'SCHEMA_INVALID' &&
        diagnostic.source === 'resources/invalid-schema.json' &&
        diagnostic.field === 'type',
    ),
  );
  assert.ok(
    result.diagnostics.some(
      (diagnostic) =>
        diagnostic.code === 'SCHEMA_INVALID' &&
        diagnostic.source === 'resources/invalid-schema.json' &&
        diagnostic.field === 'url',
    ),
  );
  assert.ok(
    result.diagnostics.some(
      (diagnostic) =>
        diagnostic.code === 'ID_INVALID' &&
        diagnostic.entityId === 'resource:Java_Tutorial' &&
        diagnostic.source === 'resources/invalid-id.json',
    ),
  );
  assert.ok(
    result.diagnostics.some(
      (diagnostic) =>
        diagnostic.code === 'ID_DUPLICATE' &&
        diagnostic.entityId === 'resource:shared-id' &&
        diagnostic.source === 'resources/duplicate-second.json',
    ),
  );
  assert.ok(
    result.diagnostics.some(
      (diagnostic) =>
        diagnostic.code === 'ID_DUPLICATE' &&
        diagnostic.entityId === learningPath.id &&
        diagnostic.source === 'resources/cross-collection-duplicate.json',
    ),
  );
});

test('rejects malformed, duplicate, and dangling learning resource targets', () => {
  const result = validateContent({
    paths: [{ source: 'paths/java-backend.json', data: learningPath }],
    stages: [{ source: 'stages/foundations.json', data: learningStage }],
    modules: [{ source: 'modules/java-programming-basics.json', data: learningModule }],
    points: [{ source: 'points/java-basics.md', data: knowledgePoint }],
    placements: [],
    resources: [
      {
        source: 'resources/invalid-target.json',
        data: {
          ...learningResource,
          id: 'resource:invalid-target',
          targets: ['attachment:diagram', 'path:Java_Backend'],
        },
      },
      {
        source: 'resources/duplicate-target.json',
        data: {
          ...learningResource,
          id: 'resource:duplicate-target',
          targets: ['point:java-basics', 'point:java-basics'],
        },
      },
      {
        source: 'resources/dangling-targets.json',
        data: {
          ...learningResource,
          id: 'resource:dangling-targets',
          targets: [
            'path:missing',
            'stage:missing',
            'module:missing',
            'point:missing',
          ],
        },
      },
    ],
  });

  assert.equal(result.ok, false);
  assert.ok(
    result.diagnostics.some(
      (diagnostic) =>
        diagnostic.code === 'REFERENCE_INVALID' &&
        diagnostic.source === 'resources/invalid-target.json' &&
        diagnostic.entityId === 'resource:invalid-target' &&
        diagnostic.field === 'targets' &&
        diagnostic.relatedId === 'attachment:diagram',
    ),
  );
  assert.ok(
    result.diagnostics.some(
      (diagnostic) =>
        diagnostic.code === 'REFERENCE_INVALID' &&
        diagnostic.source === 'resources/invalid-target.json' &&
        diagnostic.relatedId === 'path:Java_Backend',
    ),
  );
  assert.ok(
    result.diagnostics.some(
      (diagnostic) =>
        diagnostic.code === 'REFERENCE_DUPLICATE' &&
        diagnostic.source === 'resources/duplicate-target.json' &&
        diagnostic.entityId === 'resource:duplicate-target' &&
        diagnostic.field === 'targets' &&
        diagnostic.relatedId === 'point:java-basics',
    ),
  );
  for (const missingTarget of [
    'path:missing',
    'stage:missing',
    'module:missing',
    'point:missing',
  ]) {
    assert.ok(
      result.diagnostics.some(
        (diagnostic) =>
          diagnostic.code === 'REFERENCE_DANGLING' &&
          diagnostic.source === 'resources/dangling-targets.json' &&
          diagnostic.entityId === 'resource:dangling-targets' &&
          diagnostic.field === 'targets' &&
          diagnostic.relatedId === missingTarget,
      ),
      `expected dangling diagnostic for ${missingTarget}`,
    );
  }
});
