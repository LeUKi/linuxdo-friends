import type { ActivityRefreshKind } from "../shared/types";
import { DREDGE_FUNCTIONS, type DredgeFunctionName } from "./dredgeExpression";

export interface DredgeExpressionFieldView {
  name: DredgeFunctionName;
  label: string;
  description: string;
}

const base = new Map(DREDGE_FUNCTIONS.map((field) => [field.name, field]));

const contextualText: Record<ActivityRefreshKind, Partial<Record<DredgeFunctionName, Pick<DredgeExpressionFieldView, "label" | "description">>>> = {
  topic: {
    title: { label: "主题标题", description: "当前话题的标题。" },
    text: { label: "首帖摘要", description: "当前话题首帖的摘要，可能截断。" }
  },
  reply: {
    title: { label: "主题标题", description: "回复所属主题的标题。" },
    text: { label: "回复摘要", description: "当前回复的摘要，可能截断。" }
  },
  boost: {
    title: { label: "主题标题", description: "Boost 关联主题的标题。" },
    text: { label: "关联帖子摘要", description: "Boost 关联帖子的摘要，可能截断。" },
    boost: { label: "Boost 附言", description: "Boost 动态里的附言；没有附言时为空文本。" }
  },
  reaction: {
    title: { label: "主题标题", description: "回应关联主题的标题。" },
    text: { label: "关联帖子摘要", description: "回应关联帖子的摘要，可能截断。" },
    emoji: { label: "回应表情", description: "回应动态里的原始表情名称。" }
  },
  like: {
    title: { label: "主题标题", description: "点赞关联主题的标题。" },
    text: { label: "关联帖子摘要", description: "点赞关联帖子的摘要，可能截断。" }
  }
};

const ordinaryFieldsByKind: Record<ActivityRefreshKind, DredgeFunctionName[]> = {
  topic: ["topic", "title", "text", "allText"],
  reply: ["topic", "title", "text", "allText"],
  boost: ["topic", "boost", "text", "title", "allText"],
  reaction: ["topic", "emoji", "text", "title", "allText"],
  like: ["topic", "text", "title", "allText"]
};

export function dredgeExpressionFieldView(name: DredgeFunctionName, kind?: ActivityRefreshKind): DredgeExpressionFieldView {
  const definition = base.get(name);
  if (!definition) return { name, label: name, description: "" };
  const contextual = kind ? contextualText[kind][name] : undefined;
  return {
    name,
    label: contextual?.label ?? definition.label.replace("转发", "Boost"),
    description: contextual?.description ?? definition.description.replace("转发", "Boost")
  };
}

export function ordinaryDredgeExpressionFields(kind?: ActivityRefreshKind): DredgeExpressionFieldView[] {
  const names = kind ? ordinaryFieldsByKind[kind] : DREDGE_FUNCTIONS.filter((field) => !field.parameters.length && field.name !== "kind").map((field) => field.name);
  return names.map((name) => dredgeExpressionFieldView(name, kind));
}
