<template>
  <svg aria-label="ePass Next 电子通行证" fill="none" role="img" viewBox="0 0 480 312">
    <defs>
      <pattern id="ticks" height="7" patternUnits="userSpaceOnUse" width="8"><path d="M0 0V7" stroke="currentColor" /></pattern>
      <pattern id="hatch" height="5" patternUnits="userSpaceOnUse" width="5"><path d="M0 5L5 0" stroke="#fa8833" /></pattern>
    </defs>

    <g opacity=".42" stroke="currentColor" stroke-width=".8">
      <circle cx="256" cy="154" r="137" stroke-dasharray="2 4" />
      <circle cx="256" cy="154" r="114" />
      <path d="M256 0V312M36 154H472M106 48h18m-9-9v18m276 203h18m-9-9v18M68 230h48l45-47M338 115l55-55h55" />
    </g>

    <circle
      cx="265"
      cy="157"
      fill="url(#hatch)"
      opacity=".72"
      r="119"
    />

    <circle cx="265" cy="157" fill="#e9782c" r="98" />
    <path d="M103 280h94M316 30h98" opacity=".6" stroke="currentColor" />
    <path d="M103 282h94v7h-94zM316 21h98v7h-98z" fill="url(#ticks)" opacity=".6" />

    <g transform="translate(142 5) scale(.24)">
      <image height="1260" :href="device" style="filter:drop-shadow(14px 22px 14px #18141142)" width="940" />
      <image height="768" :href="display" transform="matrix(1 .25028 -.12638 1.08084 273.36 181.25)" width="432" />
    </g>

    <g fill="currentColor" font-family="monospace" font-size="10" letter-spacing="1">
      <text x="384" y="53">720×1280</text><text x="44" y="222">D1s</text>
    </g>
  </svg>
</template>
<script setup lang="ts">
  import display from '@/assets/display.jpg'
  import device from '@/assets/epass-cad.png'
</script>
