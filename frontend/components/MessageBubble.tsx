import type { ChatMessage, DishResult } from "@/lib/api";
import { DishCard } from "./DishCard";

interface MessageBubbleProps {
  message: ChatMessage;
  dishes?: DishResult[];
}

function parseMarkdown(text: string) {
  const lines = text.split("\n");
  const elements: React.ReactNode[] = [];
  let listItems: string[] = [];

  const flushList = (key: string) => {
    if (listItems.length > 0) {
      elements.push(
        <ul key={key} className="flex flex-col gap-1 pl-1">
          {listItems.map((item, i) => (
            <li key={i} className="flex gap-2">
              <span style={{ color: "var(--gali-cyan)" }}>•</span>
              <span dangerouslySetInnerHTML={{ __html: applyBold(item) }} />
            </li>
          ))}
        </ul>
      );
      listItems = [];
    }
  };

  lines.forEach((line, i) => {
    const isBullet = /^\s*[\*\-]\s+/.test(line);
    if (isBullet) {
      listItems.push(line.replace(/^\s*[\*\-]\s+/, ""));
    } else {
      flushList(`list-${i}`);
      if (!line.trim()) {
        if (elements.length > 0) elements.push(<div key={`br-${i}`} className="h-1" />);
      } else {
        elements.push(
          <p key={i} dangerouslySetInnerHTML={{ __html: applyBold(line) }} />
        );
      }
    }
  });
  flushList("list-end");

  return elements;
}

function applyBold(text: string) {
  return text.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
}

export function MessageBubble({ message, dishes }: MessageBubbleProps) {
  const isUser = message.role === "user";

  return (
    <div className={`flex ${isUser ? "justify-end" : "justify-start"}`}>
      <div className={`flex flex-col gap-2 ${isUser ? "items-end max-w-[82%]" : "items-start w-full"}`}>
        <div
          className="rounded-2xl px-4 py-3 text-sm leading-relaxed"
          style={
            isUser
              ? {
                  background: "var(--gali-green)",
                  color: "#0d0d0d",
                  fontWeight: 600,
                  borderBottomRightRadius: "4px",
                }
              : {
                  background: "var(--gali-surface)",
                  color: "var(--gali-text)",
                  border: "1px solid var(--gali-border)",
                  borderBottomLeftRadius: "4px",
                  width: "100%",
                }
          }
        >
          {isUser ? (
            message.content
          ) : (
            <div className="flex flex-col gap-1">{parseMarkdown(message.content)}</div>
          )}
        </div>

        {!isUser && dishes && dishes.length > 0 && (
          <div className="w-full overflow-x-auto no-scrollbar pb-1">
            <div className="flex gap-3" style={{ width: "max-content" }}>
              {dishes.map((dish) => (
                <DishCard key={dish.dish_name} dish={dish} />
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
