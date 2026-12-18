import { VoiceInputContext } from "./shared/voice-input";
import { VoiceInput } from "./features/desktop/VoiceInput";
import { InspectorProvider } from "./features/desktop/InspectorContext";
import { Component, type ErrorInfo, type ReactNode } from "react";
import { AppShell } from "./app/AppShell";
import { BookAppShell } from "./app/book/BookAppShell";
import { currentAppearance, useAppearance } from "./shared/appearance";
import { currentLocale, translate, useI18n } from "./shared/i18n";
import { useLiveRevision } from "./shared/routing";

class AppErrorBoundary extends Component<{ children: ReactNode }, { error?: Error }> {
  state: { error?: Error } = {};

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(translate(currentLocale(), "The Way Here 页面渲染失败"), error, info);
  }

  render() {
    if (this.state.error) return <FatalError message={this.state.error.message} />;
    return this.props.children;
  }
}

/** 整页打不开时先给人一句话和一条路；原始报错留给排查，收在「技术细节」里。 */
export function FatalError({ message }: { message: string }) {
  const { t } = useI18n();
  // 错误边界外面这一层没有订阅外观，看 <html> 上的投影（main.tsx 在渲染前就挂好了）。默认外观保留 main 的写法：直接把报错给人看。
  const book = currentAppearance() === "book";
  return <div className="fatal-error"><div><span>{t("页面没有正确展开")}</span><h1>{t("页面暂时无法打开")}</h1>{book ? <><p>{t("这一页翻不开了。重新加载一次通常就能接着读，还是不行就关掉再打开。")}</p><details><summary>{t("技术细节")}</summary><pre>{message}</pre></details></> : <p>{message}</p>}<button onClick={() => window.location.reload()}>{t("重新加载")}</button></div></div>;
}

export default function App() {
  const revision = useLiveRevision();
  const [appearance] = useAppearance();
  return <AppErrorBoundary><VoiceInputContext.Provider value={(onConfirm) => <VoiceInput onConfirm={onConfirm} />}><InspectorProvider>{appearance === "book" ? <BookAppShell revision={revision} /> : <AppShell revision={revision} />}</InspectorProvider></VoiceInputContext.Provider></AppErrorBoundary>;
}
