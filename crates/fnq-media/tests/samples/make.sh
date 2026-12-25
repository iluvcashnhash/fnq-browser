#!/bin/bash
# Makes all samples of this folder anew. Needs ffmpeg on the machine of whoever changes them; the tests only read the files.
set -e
cd "$(dirname "$0")"
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
F="ffmpeg -v error -y -fflags +bitexact -flags:v +bitexact -flags:a +bitexact"
printf '1\n00:00:00,500 --> 00:00:01,500\nFirst <i>line</i>\n\n2\n00:00:02,000 --> 00:00:03,000\nВторая\n' > "$T/s.srt"
printf ';FFMETADATA1\ntitle=Test film\nartist=Nobody\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=2000\ntitle=One\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=2000\nEND=5000\ntitle=Two\n' > "$T/m.txt"
# Five seconds, a key picture every two, B pictures, a tone, two texts, two chapters.
$F -f lavfi -i testsrc2=s=160x90:r=25:d=5 -f lavfi -i sine=440:d=5 -i "$T/s.srt" -i "$T/m.txt" -map 0 -map 1 -map 2 -map_metadata 3 -map_chapters 3 \
  -c:v libx264 -preset veryslow -crf 38 -g 50 -keyint_min 50 -sc_threshold 0 -bf 2 -pix_fmt yuv420p -c:a aac -b:a 24k -c:s srt h264.mkv
$F -i h264.mkv -map 0 -c copy -c:s mov_text h264.mp4
$F -i h264.mkv -map 0:v -map 0:a -c copy -movflags frag_keyframe+empty_moov fragments.mp4
# The same pictures in other boxes, with other sounds. B pictures wherever the codec has them.
V="-f lavfi -i testsrc2=s=160x90:r=25:d=5 -f lavfi -i sine=440:r=48000:d=5"
$F -i h264.mkv -f lavfi -i sine=440:r=48000:d=5 -map 0:v -map 1:a -c:v copy -c:a ac3 -b:a 64k -metadata:s:a language=rus h264.ts
$F -i h264.mkv -f lavfi -i sine=440:r=48000:d=5 -map 0:v -map 1:a -c:v copy -bsf:v h264_mp4toannexb -c:a mp3 -b:a 32k h264.avi
$F -i h264.mkv -map 0:v -map 0:a -c copy h264.flv
$F $V -c:v libx265 -preset fast -crf 40 -x265-params log-level=none:keyint=50 -c:a eac3 -b:a 64k hevc.mkv
$F $V -c:v mpeg4 -bf 2 -g 50 -b:v 60k -vtag XVID -c:a mp3 -b:a 32k xvid.avi
$F $V -c:v mpeg2video -bf 2 -g 12 -b:v 200k -c:a mp2 -b:a 48k -f dvd mpeg2.mpg
$F $V -c:v libvpx-vp9 -g 50 -b:v 40k -c:a libopus -b:a 24k vp9.webm
$F -f lavfi -i testsrc2=s=160x90:r=25:d=1 -f lavfi -i sine=440:r=48000:d=1 -c:v prores_ks -profile:v 0 -c:a pcm_s16be prores.mov
$F $V -c:v wmv2 -b:v 40k -c:a wmav2 -b:a 32k windows.wmv
$F -f lavfi -i sine=440:r=44100:d=2 -metadata title=Tone -metadata artist=Nobody -metadata album=Tones -metadata track=3 -write_id3v2 1 tone.aiff
$F -f lavfi -i sine=440:r=44100:d=2 -metadata title=Tone -metadata artist=Nobody -metadata album=Tones -metadata track=3 -c:a libmp3lame -b:a 48k tone.mp3
# Two languages, and a text with its own look and places.
printf '[Script Info]\nScriptType: v4.00+\nPlayResX: 160\nPlayResY: 90\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,Arial,9,&H0000FFFF,&H0,&H0,&H0,0,0,0,0,100,100,0,0,1,1,0,2,5,5,5,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:00.00,0:00:05.00,Default,,0,0,0,,Below\nDialogue: 0,0:00:00.00,0:00:05.00,Default,,0,0,0,,{\\an8\\b1}Above\n' > "$T/s.ass"
$F -i h264.mkv -f lavfi -i sine=880:d=5 -i "$T/s.ass" -map 0:v -map 0:a -map 1:a -map 2 -map_chapters -1 -c:v copy -c:a aac -b:a 24k -c:s ass \
  -metadata:s:a:0 language=eng -metadata:s:a:1 language=rus -metadata:s:s:0 language=eng tracks.mkv
# A quarter of an hour of silence with three chapters, as an audio book.
printf ';FFMETADATA1\ntitle=A quiet book\nartist=Nobody\n[CHAPTER]\nTIMEBASE=1/1\nSTART=0\nEND=300\ntitle=First\n[CHAPTER]\nTIMEBASE=1/1\nSTART=300\nEND=600\ntitle=Second\n[CHAPTER]\nTIMEBASE=1/1\nSTART=600\nEND=900\ntitle=Third\n' > "$T/b.txt"
$F -f lavfi -i anullsrc=r=22050:cl=mono -i "$T/b.txt" -t 900 -map 0 -map_metadata 1 -map_chapters 1 -c:a aac -b:a 8k -f ipod book.m4b
