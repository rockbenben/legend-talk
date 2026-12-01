import { Avatar as AntAvatar } from 'antd';

interface AvatarProps {
  emoji: string;
  color: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
}

const sizes = { xs: 24, sm: 32, md: 42, lg: 56 };
const fontSizes = { xs: 13, sm: 16, md: 20, lg: 28 };

/**
 * Harmonious mineral/editorial RGBs per character color.
 * Mixed into the elevated paper surface with color-mix() so the result stays
 * opaque (stacked avatars occlude cleanly) while belonging to the salon palette.
 */
export const tintRgb: Record<string, string> = {
  blue: '91, 136, 178',
  red: '186, 92, 92',
  green: '95, 138, 108',
  emerald: '82, 142, 124',
  teal: '78, 138, 142',
  cyan: '78, 142, 162',
  indigo: '108, 118, 178',
  violet: '138, 114, 174',
  purple: '152, 112, 166',
  amber: '186, 142, 72',
  orange: '190, 122, 78',
  pink: '178, 112, 136',
  gray: '140, 134, 122',
  stone: '146, 138, 124',
  slate: '122, 134, 148',
  sky: '88, 146, 180',
  zinc: '134, 134, 140',
  rose: '184, 102, 114',
  yellow: '184, 152, 72',
  lime: '132, 154, 82',
};

export function Avatar({ emoji, color, size = 'md' }: AvatarProps) {
  const rgb = tintRgb[color] || tintRgb.gray;
  // 16% mineral tint mixed into elevated paper -> opaque, warm, editorial
  const opaqueBg = `color-mix(in srgb, rgb(${rgb}) 16%, var(--lt-paper-elevated, var(--ant-color-bg-elevated)))`;
  const innerRing = `color-mix(in srgb, rgb(${rgb}) 28%, var(--lt-rule, var(--ant-color-border)))`;
  return (
    <AntAvatar
      shape="circle"
      size={sizes[size]}
      style={{
        background: opaqueBg,
        fontSize: fontSizes[size],
        lineHeight: 1,
        boxShadow: `inset 0 0 0 1px ${innerRing}, 0 0 0 2px var(--lt-paper-elevated, var(--ant-color-bg-container))`,
      }}
    >
      {emoji}
    </AntAvatar>
  );
}
