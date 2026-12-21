import { cn } from '@/lib/utils'
export function Badge({
  children,
  tone = 'green',
}: {
  children: React.ReactNode
  tone?: 'green' | 'orange' | 'neutral' | 'red'
}) {
  return (
    <span
      className={cn(
        'inline-flex max-w-full items-center rounded px-2.5 py-1 text-xs leading-normal font-medium whitespace-normal',
        {
          green: 'bg-[#eef4e5] text-[#46652b]',
          orange: 'bg-[#fff0e6] text-[#92531f]',
          neutral: 'bg-[#f0f2ed] text-[#57634b]',
          red: 'bg-red-50 text-red-600',
        }[tone],
      )}
    >
      {children}
    </span>
  )
}
