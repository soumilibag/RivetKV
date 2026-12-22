import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Pause, Play, RotateCcw } from 'lucide-react';
import { capture } from '../api/recording';

function Rack({ x, y, id, role }: { x: number; y: number; id: number; role: string }) {
  const leader = role === 'leader',
    down = role === 'offline';
  const light = down ? '#ff7766' : leader ? '#ff802e' : '#b7c6d1';
  return (
    <g transform={`translate(${x},${y})`}>
      <ellipse rx="140" ry="55" cy="84" fill="black" opacity=".4" filter="url(#fog)" />
      <path d="M-110 77L0 23 110 77 0 132Z" fill="#111317" stroke={light} strokeOpacity=".28" />
      <g opacity={down ? 0.36 : 1}>
        {leader && <ellipse rx="109" ry="66" cy="25" filter="url(#fog)" fill="#ff6510" opacity=".26" />}
        {[3, 2, 1, 0].map((i) => (
          <g key={i} transform={`translate(0 ${i * 21})`}>
            <path d="M-81 0L0 -40 81 0V22L0 62 -81 22Z" fill="#07090c" />
            <path
              d="M-78 14L0 53 78 14"
              stroke={leader ? '#ff7125' : '#9da8b2'}
              strokeWidth="3"
              opacity={leader ? 1 : 0.38}
            />
            {leader && (
              <path
                d="M-81 14L0 54 81 14"
                fill="none"
                stroke="#ff6600"
                strokeWidth="7"
                filter="url(#shine)"
              />
            )}
            <path
              d="M-88 0L0 43 88 0V12Q88 15 84 17L6 55Q0 58 -6 55L-84 17Q-88 15 -88 12Z"
              fill={leader ? 'url(#hotSide)' : 'url(#side)'}
              stroke="#0a0b0d"
              strokeWidth=".9"
            />
            <path
              d="M-85 3L-6 42Q0 45 6 42L85 3Q91 0 85 -3L6 -42Q0 -45 -6 -42L-85 -3Q-91 0 -85 3Z"
              fill={leader ? 'url(#hot)' : 'url(#metal)'}
              stroke={leader ? '#ffaf6c' : '#788089'}
              strokeWidth="1.2"
            />
            <path d="M0 44v12" stroke="#fff" opacity=".24" />
            <g transform="matrix(1,.49,0,1,-74,13)">
              {[0, 1, 2].map((k) => (
                <circle key={k} cx={k * 6} r="1.7" fill={leader ? '#fff2c9' : k ? '#87919b' : '#ff8637'} />
              ))}
              <path d="M30 0h32" stroke="#15171a" opacity=".6" strokeWidth="2" />
            </g>
            <g transform="matrix(1,-.49,0,1,20,40)">
              {Array.from({ length: 14 }, (_, k) => (
                <path key={k} d={`M${k * 4} 0v5`} stroke="#050708" strokeWidth="2" opacity=".6" />
              ))}
            </g>
          </g>
        ))}
        <path d="M-71 0L0 -35 71 0 0 35Z" stroke={leader ? '#ffdaaa' : '#c0c9d0'} fill="none" opacity=".35" />
        <g
          transform="matrix(1 .49 -1 .49 0 0)"
          fill="none"
          stroke={leader ? '#fff5e8' : '#b1bbc4'}
          strokeWidth="3.2"
          strokeLinejoin="round"
        >
          <path d="M-16 -7L0 -15 16 -7 0 1Z M-16 0L0 8 16 0 M-16 7L0 15 16 7" />
        </g>
      </g>
      <g
        className={id === 3 ? 'rack-top' : 'rack-bottom'}
        transform={id === 3 ? 'translate(0 -77)' : 'translate(0 156)'}
      >
        <path d={id === 3 ? 'M0 14v16' : 'M0 -14v-11'} stroke={light} opacity=".6" strokeDasharray="2 2" />
        <rect
          x="-76"
          y="-16"
          width="152"
          height="32"
          rx="6"
          fill="#121418"
          stroke={leader ? '#93451d' : '#363a3f'}
        />
        <circle cx="-61" r="3.5" fill={down ? '#f26d61' : '#53d89e'} />
        <text x="-50" y="4.5" fontSize="13" fill="#eceff2">
          N0{id}
        </text>
        <text x="-10" y="4.5" fontSize="12" fill={light}>
          {role.toUpperCase()}
        </text>
      </g>
    </g>
  );
}

export default function ClusterArt() {
  const { data, isError, refetch } = useQuery({
    queryKey: ['recording'],
    queryFn: capture,
    staleTime: Infinity,
    retry: false,
  });
  const frames = data?.frames.filter((f) => f.title) ?? [];
  const [index, seek] = useState(0);
  const [playing, play] = useState(false);
  const frame = frames[index];
  const done = index === frames.length - 1;
  useEffect(() => {
    if (!playing) return;
    if (done) {
      play(false);
      return;
    }
    const tick = setTimeout(() => seek((i) => i + 1), 1850);
    return () => clearTimeout(tick);
  }, [index, playing, done]);
  const role = (id: number) => frame?.nodes.find((n) => n.id === id)?.status.groups[0]?.role ?? 'offline';
  return (
    <figure className="machine">
      <svg
        className="rig"
        viewBox="0 0 660 463"
        role="img"
        aria-label={
          frame ? [1, 2, 3].map((i) => 'Node ' + i + ' ' + role(i)).join(', ') : 'Loading recorded cluster'
        }
      >
        <defs>
          <pattern id="lattice" width="68" height="34" patternUnits="userSpaceOnUse">
            <path d="M0 0L68 34M0 34L68 0" stroke="#878f9a" opacity=".24" strokeWidth=".8" />
            <circle cx="34" cy="17" r="1.3" fill="#6a717d" opacity=".64" />
          </pattern>
          <radialGradient id="fade">
            <stop offset=".44" stopColor="white" />
            <stop offset="1" stopColor="white" stopOpacity="0" />
          </radialGradient>
          <mask id="boundary">
            <ellipse cx="330" cy="236" rx="416" ry="280" fill="url(#fade)" />
          </mask>
          <linearGradient id="side">
            <stop stopColor="#333943" />
            <stop offset=".49" stopColor="#242830" />
            <stop offset=".51" stopColor="#14171c" />
            <stop offset="1" stopColor="#232832" />
          </linearGradient>
          <linearGradient id="hotSide">
            <stop stopColor="#df5815" />
            <stop offset=".49" stopColor="#ff772a" />
            <stop offset=".51" stopColor="#9c3007" />
            <stop offset="1" stopColor="#cd4508" />
          </linearGradient>
          <linearGradient id="metal" x2="0.7" y2="1">
            <stop stopColor="#646c76" />
            <stop offset="1" stopColor="#2b3039" />
          </linearGradient>
          <linearGradient id="hot" x2="0.8" y2="1">
            <stop stopColor="#ffc185" />
            <stop offset=".5" stopColor="#ff812d" />
            <stop offset="1" stopColor="#f85508" />
          </linearGradient>
          <filter id="fog" x="-70%" y="-90%" width="240%" height="280%">
            <feGaussianBlur stdDeviation="24" />
          </filter>
          <filter id="shine" x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="4" />
          </filter>
        </defs>
        <g mask="url(#boundary)">
          <rect x="-100" y="-40" width="860" height="560" fill="url(#lattice)" />
          {[-2, -1, 0, 1, 2].map((i) => (
            <path
              key={i}
              d={`M${330 + i * 136} 80v204`}
              strokeDasharray="2 6"
              stroke="#a0a9b3"
              opacity=".18"
            />
          ))}
          {[
            [58, 148],
            [602, 148],
            [330, 420],
            [126, 80],
            [534, 80],
            [24, 301],
            [636, 301],
          ].map(([x, y]) => (
            <path key={String(x)} transform={`translate(${x} ${y})`} d="M-5 0H5M0 -5V5" stroke="#b0b7bd" />
          ))}
        </g>
        {frame && (
          <>
            {(
              [
                [3, 1, 'M330 182L126 284'],
                [3, 2, 'M330 182L534 284'],
                [1, 2, 'M126 284L317 380Q330 386 343 380L534 284'],
              ] as const
            ).map(([a, b, d]) => {
              const active =
                role(a) !== 'offline' &&
                role(b) !== 'offline' &&
                (role(a) === 'leader' || role(b) === 'leader');
              return (
                <g key={d} fill="none">
                  <path
                    d={d}
                    stroke={active ? '#ff6a13' : '#646b76'}
                    strokeWidth={active ? 2 : 1.6}
                    strokeDasharray={active ? undefined : '6 6'}
                  />
                  {active && (
                    <>
                      <path d={d} stroke="#ff610a" strokeWidth="5" filter="url(#shine)" opacity=".7" />
                      <path
                        d={d}
                        stroke="#ffe0b3"
                        strokeWidth="3.4"
                        strokeLinecap="round"
                        strokeDasharray="6 99"
                        className="signal"
                        style={{ animationDirection: role(a) === 'leader' ? 'normal' : 'reverse' }}
                      />
                    </>
                  )}
                </g>
              );
            })}
            <Rack x={330} y={108} id={3} role={role(3)} />
            <Rack x={126} y={241} id={1} role={role(1)} />
            <Rack x={534} y={241} id={2} role={role(2)} />
          </>
        )}
      </svg>
      {frame ? (
        <figcaption>
          <button
            className="player"
            aria-label={playing ? 'Pause replay' : done ? 'Restart replay' : 'Play failover'}
            onClick={() => {
              if (done) seek(0);
              play(!playing);
            }}
          >
            <span className="play">{playing ? <Pause /> : done ? <RotateCcw /> : <Play />}</span>
            <span aria-live="polite">{index ? frame.title : 'Replay failover'}</span>
          </button>
          <div className="ticks">
            {frames.map((f, i) => (
              <button
                key={f.at}
                aria-label={f.title}
                title={f.title}
                aria-pressed={i === index}
                onClick={() => {
                  play(false);
                  seek(i);
                }}
                className={i <= index ? 'lit' : ''}
              />
            ))}
          </div>
        </figcaption>
      ) : (
        <figcaption>
          {isError ? <button onClick={() => void refetch()}>Retry recording</button> : 'Loading recording…'}
        </figcaption>
      )}
    </figure>
  );
}
