// Two lines of cut lettering, with a keyhole in the A.
export function Wordmark({compact = false}:{compact?:boolean}) {
  const id = compact ? "mini" : "full";
  return (
    <svg className={compact ? "mini-logo" : "logo"} viewBox="0 0 725 333" role="img" aria-label="SpyCatcher">
      <defs>
        <g id={id + "-top"} fillRule="evenodd">
          <path d="M2 89H38V104Q38 114 46 114Q54 114 54 105C54 93 46 89 30 79C9 66 2 56 2 38Q2 2 46 2Q89 2 89 38V51H54V38Q54 29 46 29Q39 29 39 37C39 46 50 52 66 62C86 76 92 86 92 106Q92 143 46 143Q2 143 2 108Z"/>
          <path d="M100 5H150Q192 5 192 42V62Q192 99 153 99H139V140H100ZM139 34V71H145Q155 71 155 60V45Q155 34 145 34Z"/>
          <path d="M190 5H230L241 53L251 5H291L260 95V140H221V95Z"/>
          <path d="M-141 38H-13V57H-126ZM-112 69H-13V86H-98ZM-82 98H-13V114H-68ZM303 38H431L416 57H303ZM303 69H402L388 86H303ZM303 98H372L358 114H303Z"/>
        </g>
        <g id={id + "-bottom"} fillRule="evenodd">
          <path id={id+"-c"} d="M93 60H55V40Q55 29 47 29Q39 29 39 40V104Q39 115 47 115Q55 115 55 104V81H93V101Q93 143 47 143Q1 143 1 101V44Q1 2 47 2Q93 2 93 44Z"/>
          <path d="M97 140L119 5H175L198 140H159L157 121H138L136 140ZM143 75L137 100H158L152 75A13 13 0 1 0 143 75Z"/>
          <path d="M188 5H282V37H255V140H216V37H188Z"/>
          <use href={"#"+id+"-c"} x="287"/>
          <path d="M389 5H427V55H444V5H482V140H444V87H427V140H389Z"/>
          <path d="M491 5H569V36H529V56H565V86H529V109H570V140H491Z"/>
          <path d="M578 5H630Q671 5 671 38V49Q671 68 654 74Q671 80 671 100V140H633V99Q633 89 622 89H616V140H578ZM616 33V61H624Q633 61 633 51V43Q633 33 624 33Z"/>
        </g>
        <filter id={id + "-grain"} x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
          <feTurbulence type="fractalNoise" baseFrequency=".58" numOctaves="3" stitchTiles="stitch" result="noise"/>
          <feColorMatrix type="saturate" values="0" in="noise" result="gray"/>
          <feComponentTransfer in="gray" result="flecks"><feFuncR type="linear" slope="4.5" intercept="-.8"/><feFuncG type="linear" slope="4.5" intercept="-.8"/><feFuncB type="linear" slope="4.5" intercept="-.8"/></feComponentTransfer>
          <feComposite in="flecks" in2="SourceGraphic" operator="in" result="texture"/>
          <feBlend in="SourceGraphic" in2="texture" mode="multiply"/>
        </filter>
      </defs>
      <g transform="translate(57 9) skewX(-8)">
        <g transform="translate(165 0) scale(1.17 1.07)">
          <use href={"#"+id+"-top"} fill="#dc4227" x="-4" y="8"/>
          <use href={"#"+id+"-top"} fill="#ffbf24" filter={compact ? undefined : "url(#"+id+"-grain)"}/>
        </g>
        <g transform="translate(0 168)">
          <use href={"#"+id+"-bottom"} fill="#e94224" x="-4" y="8"/>
          <use href={"#"+id+"-bottom"} fill="#fff1d0" filter={compact ? undefined : "url(#"+id+"-grain)"}/>
        </g>
      </g>
    </svg>
  );
}

export function Spark({className}:{className: string}) {
  return <svg className={"spark "+className} viewBox="0 0 22 36" aria-hidden="true"><path fill="currentColor" d="M11 0C12 16 12 16 22 18C12 19 12 20 11 36C10 20 10 19 0 18C10 16 10 16 11 0Z"/></svg>;
}
