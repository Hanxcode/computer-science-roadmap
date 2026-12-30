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
