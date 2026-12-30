export const DIFFICULTIES = ['入门', '进阶', '高级'] as const;

export type Difficulty = (typeof DIFFICULTIES)[number];

export const LEARNING_PRIORITIES = ['必学', '选学', '拓展'] as const;

export type LearningPriority = (typeof LEARNING_PRIORITIES)[number];
