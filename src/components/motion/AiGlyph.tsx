/** The Reverie mark on any AI action: still at rest, turning while it works. */
import { IconAi } from '../Icons';
import { GlobeLoader } from '../GlobeLoader';

export function AiGlyph({ busy = false, size = 16 }: { busy?: boolean; size?: number }) {
  return busy ? <GlobeLoader size={size} title="Working" /> : <IconAi size={size} />;
}
