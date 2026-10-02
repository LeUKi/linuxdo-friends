import React, { useMemo } from "react";
import { describeDredgeExpressionParts, type DredgeExpression } from "../domain/dredgeExpression";
import { EmojiByName } from "./EmojiText";

export function DredgeExpressionDescription({ expression }: { expression: DredgeExpression | null }) {
  const parts = useMemo(() => describeDredgeExpressionParts(expression), [expression]);
  return <span className="dredge-expression-description">{parts.map((part, index) => part.type === "emoji"
    ? <EmojiByName key={index} name={part.name} showName label={part.text} />
    : <React.Fragment key={index}>{part.text}</React.Fragment>)}</span>;
}
