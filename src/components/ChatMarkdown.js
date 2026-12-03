import { memo } from 'react';
import MarkdownIt from 'markdown-it';

const markdown = new MarkdownIt({ html: false, breaks: true });

function ChatMarkdown({ content }) {
  const env = {};
  const tokens = markdown.parse(content, env);
  const [first] = tokens;
  // Assistants sometimes wrap the entire document in a Markdown code fence.
  const isWrappedDocument = tokens.length === 1 && first.type === 'fence'
    && /^(md|markdown)$/i.test(first.info.trim());
  const html = isWrappedDocument
    ? markdown.render(first.content)
    : markdown.renderer.render(tokens, markdown.options, env);

  return <div className="chat-markdown" dangerouslySetInnerHTML={{ __html: html }} />;
}

export default memo(ChatMarkdown);
