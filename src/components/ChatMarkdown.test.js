import { render, screen } from '@testing-library/react';
import ChatMarkdown from './ChatMarkdown';

test('previews a fenced Markdown document while preserving embedded code and literal HTML', () => {
  const content = [
    '~~~~markdown',
    '# Notes',
    '- **First item**',
    '',
    '```html',
    '<button>Example</button>',
    '```',
    '',
    '<button>Literal text</button>',
    '~~~~',
  ].join('\n');
  render(<ChatMarkdown content={content} />);
  expect(screen.getByRole('heading', { name: 'Notes' })).toBeVisible();
  expect(screen.getByRole('listitem').querySelector('strong')).toHaveTextContent('First item');
  expect(screen.getByText('<button>Example</button>').tagName).toBe('CODE');
  expect(screen.getByText('<button>Literal text</button>')).toBeVisible();
  expect(screen.queryByRole('button')).toBeNull();
});
