import { BlockView } from './blocks';

/** Кусок отчёта «пути — ссылками» (piece, part: "file-links", пузырь file-path-links): настоящий блок текста отчёта
 * с голыми путями — без обратных кавычек. Есть файл в папке проекта — путь нажимается; нет — остаётся текстом. */
export const FILE_LINKS_PIECE = typeof location !== 'undefined' && new URLSearchParams(location.search).get('part') === 'file-links';

const MD = [
  '- Звук для примера: screen/data/media/player-sample-2.m4a',
  '- Правила отчёта — docs/report-rules.md, поиск путей — src/report/paths.ts:20.',
  '- Такого файла нет: docs/нет-такого-файла.md',
].join('\n');

export function FileLinksPiece() {
  return (
    <div className="file-links-piece">
      <BlockView block={{ id: 'p1', type: 'text', md: MD }} bubbleId="file-path-links" comments={[]} />
    </div>
  );
}
