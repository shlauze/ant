// Generated from the supplied ANT SVGs by scripts/generate-ant-icons.mjs.
// Edit the source SVGs, then regenerate. Geometry and the 1.7 px stroke are preserved.
import { forwardRef, type ReactNode, type SVGProps, type ComponentType } from 'react'

export type AntIconProps = SVGProps<SVGSVGElement> & { size?: number | string }
export type IconComponent = ComponentType<AntIconProps>

function createIcon(name: string, drawing: ReactNode) {
  const Icon = forwardRef<SVGSVGElement, AntIconProps>(function AntIcon(
    { size = 24, className = '', ...props }, ref,
  ) {
    return (
      <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24"
        fill="none" className={('antIcon ' + className).trim()} {...props} ref={ref}
        data-ant-icon={name} aria-hidden="true" focusable="false">
        {drawing}
      </svg>
    )
  })
  Icon.displayName = 'Ant' + name
  return Icon
}

export const AntHome = /* @__PURE__ */ createIcon('home', <g fill="none" stroke="currentColor" color="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M3 10.5 12 3l9 7.5V21h-6v-7H9v7H3Z"/></g>)

export const AntGoals = /* @__PURE__ */ createIcon('goals', <g fill="none" stroke="currentColor" color="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M5 21V3 M5 4c4-4 9 4 15 0v10c-6 4-11-4-15 0"/></g>)

export const AntAdd = /* @__PURE__ */ createIcon('add', <g fill="none" stroke="currentColor" color="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M12 4v16M4 12h16"/></g>)

export const AntParty = /* @__PURE__ */ createIcon('party', <g fill="none" stroke="currentColor" color="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><circle cx="9" cy="7" r="3"/><path d="M2.5 20v-2a6.5 6.5 0 0 1 13 0v2Z M16 4.5a3 3 0 0 1 0 6 M18 14a5 5 0 0 1 3.5 4.5V20"/></g>)

export const AntProfile = /* @__PURE__ */ createIcon('profile', <g fill="none" stroke="currentColor" color="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="7.5" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2Z"/></g>)

export const AntSettings = /* @__PURE__ */ createIcon('settings', <g fill="none" stroke="currentColor" color="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M10 3h4l.8 2.7 2 .9 2.5-1.3 2 3.5-2.2 1.8v2.8l2.2 1.8-2 3.5-2.5-1.3-2 .9L14 21h-4l-.8-2.7-2-.9-2.5 1.3-2-3.5 2.2-1.8v-2.8L2.7 8.8l2-3.5 2.5 1.3 2-.9Z"/><circle cx="12" cy="12" r="3"/></g>)

export const AntCommitment = /* @__PURE__ */ createIcon('commitment', <g fill="none" stroke="currentColor" color="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M9.5 14.5 7.5 16.5a3.5 3.5 0 0 1-5-5l5-5a3.5 3.5 0 0 1 5 0 M14.5 9.5l2-2a3.5 3.5 0 0 1 5 5l-5 5a3.5 3.5 0 0 1-5 0 M8.5 15.5l7-7"/></g>)

export const AntDeadline = /* @__PURE__ */ createIcon('deadline', <g fill="none" stroke="currentColor" color="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l3 2M9 2h6M12 2v3M18 5l2-2"/></g>)

export const AntCalendar = /* @__PURE__ */ createIcon('calendar', <g fill="none" stroke="currentColor" color="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="5" width="18" height="16" rx="1.5"/><path d="M7 3v4M17 3v4M3 10h18M8 15h2M14 15h2"/></g>)

export const AntProgress = /* @__PURE__ */ createIcon('progress', <g fill="none" stroke="currentColor" color="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M3 20h18M5 16v-4M10 16V8M15 16v-6M20 16V4"/></g>)

export const AntCompleted = /* @__PURE__ */ createIcon('completed', <g fill="none" stroke="currentColor" color="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9"/><path d="m7.5 12 3 3 6-6"/></g>)

export const AntFailed = /* @__PURE__ */ createIcon('failed', <g fill="none" stroke="currentColor" color="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9"/><path d="m9 9 6 6m0-6-6 6"/></g>)

export const AntLock = /* @__PURE__ */ createIcon('lock', <g fill="none" stroke="currentColor" color="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><rect x="5" y="10" width="14" height="11" rx="1.5"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3"/></g>)

export const AntChecklist = /* @__PURE__ */ createIcon('checklist', <g fill="none" stroke="currentColor" color="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><rect x="5" y="3" width="15" height="18" rx="1.5"/><path d="m8 8 1 1 2-2m-3 7 1 1 2-2m3-5h3m-3 6h3"/></g>)

export const AntDocument = /* @__PURE__ */ createIcon('document', <g fill="none" stroke="currentColor" color="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M5 3h9l5 5v13H5ZM14 3v5h5M8 13h8M8 17h6"/></g>)

export const AntUpload = /* @__PURE__ */ createIcon('upload', <g fill="none" stroke="currentColor" color="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M12 15V3m-5 5 5-5 5 5M4 14v6h16v-6"/></g>)

export const AntAttachment = /* @__PURE__ */ createIcon('attachment', <g fill="none" stroke="currentColor" color="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="m8 13 6-6a2.8 2.8 0 0 1 4 4l-8 8a4.3 4.3 0 0 1-6-6l9-9"/></g>)

export const AntReview = /* @__PURE__ */ createIcon('review', <g fill="none" stroke="currentColor" color="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6Z"/><circle cx="12" cy="12" r="2.5"/></g>)

export const AntFriendAdd = /* @__PURE__ */ createIcon('friend-add', <g fill="none" stroke="currentColor" color="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><circle cx="9" cy="7" r="3.5"/><path d="M2 21v-2a7 7 0 0 1 14 0v2ZM19 8v8m-4-4h8"/></g>)

export const AntVerifyFriend = /* @__PURE__ */ createIcon('verify-friend', <g fill="none" stroke="currentColor" color="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><circle cx="9" cy="7" r="3.5"/><path d="M2 21v-2a7 7 0 0 1 14 0v2ZM16 12l2 2 4-4"/></g>)

export const AntMessage = /* @__PURE__ */ createIcon('message', <g fill="none" stroke="currentColor" color="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M3 4h18v12H10l-5 4v-4H3Z M7 9h10M7 12h6"/></g>)

export const AntBell = /* @__PURE__ */ createIcon('bell', <g fill="none" stroke="currentColor" color="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M4 17h16l-2-4V9a6 6 0 0 0-12 0v4ZM10 21h4"/></g>)

export const AntShare = /* @__PURE__ */ createIcon('share', <g fill="none" stroke="currentColor" color="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M12 15V3m-4 4 4-4 4 4M7 10H4v11h16V10h-3"/></g>)

export const AntActivity = /* @__PURE__ */ createIcon('activity', <g fill="none" stroke="currentColor" color="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M2 12h5l3-7 4 14 3-7h5"/></g>)

export const AntStreak = /* @__PURE__ */ createIcon('streak', <g fill="none" stroke="currentColor" color="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2c1 5 7 6 7 12a7 7 0 1 1-14 0c0-4 2-6 4-8 0 3 1 4 2 4 2-2 2-5 1-8Z"/></g>)

export const AntTrophy = /* @__PURE__ */ createIcon('trophy', <g fill="none" stroke="currentColor" color="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M7 3h10v7a5 5 0 0 1-10 0ZM7 5H3v3a4 4 0 0 0 4 4M17 5h4v3a4 4 0 0 1-4 4M12 15v5M8 21h8"/></g>)

export const AntTarget = /* @__PURE__ */ createIcon('target', <g fill="none" stroke="currentColor" color="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.1"/></g>)

export const AntBolt = /* @__PURE__ */ createIcon('bolt', <g fill="none" stroke="currentColor" color="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="m13 2-9 12h7l-1 8 10-12h-7Z"/></g>)

export const AntKzt = /* @__PURE__ */ createIcon('kzt', <g fill="none" stroke="currentColor" color="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9"/><path d="M7 8h10M7 11h10M12 11v7"/></g>)

export const AntWallet = /* @__PURE__ */ createIcon('wallet', <g fill="none" stroke="currentColor" color="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M20 8V5H4v15h16v-4M4 8h16v3M16 11h5v5h-5a2.5 2.5 0 0 1 0-5Z"/></g>)

export const AntTransfer = /* @__PURE__ */ createIcon('transfer', <g fill="none" stroke="currentColor" color="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M3 7h17m-4-4 4 4-4 4M21 17H4m4-4-4 4 4 4"/></g>)

export const AntShield = /* @__PURE__ */ createIcon('shield', <g fill="none" stroke="currentColor" color="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="m12 3 8 3v6c0 4-3 7-8 9-5-2-8-5-8-9V6ZM8.5 12l2.5 2.5 5-5"/></g>)

export const AntHelp = /* @__PURE__ */ createIcon('help', <g fill="none" stroke="currentColor" color="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9"/><path d="M9 9a3 3 0 1 1 4 2.8c-1 .4-1 1.2-1 2.2M12 17h.01"/></g>)

export const AntArrowUpRight = /* @__PURE__ */ createIcon('arrow-up-right', <g fill="none" stroke="currentColor" color="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M5 19 19 5M8 5h11v11"/></g>)

export const AntChevronRight = /* @__PURE__ */ createIcon('chevron-right', <g fill="none" stroke="currentColor" color="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="m9 5 7 7-7 7"/></g>)

export const AntMore = /* @__PURE__ */ createIcon('more', <g fill="none" stroke="currentColor" color="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><circle cx="5" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.2" fill="currentColor" stroke="none"/></g>)
