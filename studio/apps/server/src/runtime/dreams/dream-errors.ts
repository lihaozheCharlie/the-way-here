export const cancelled = new Error("用户已取消本次梦境");
export const shutdown = new Error("Studio 已关闭");

export class DreamStepError extends Error {}
export class DreamBusyError extends Error {}
export class DreamRuntimeError extends Error {}

export function dreamMessage(error: unknown) {
  return error instanceof Error ? error.message.slice(0, 500) : "梦境生成失败";
}
