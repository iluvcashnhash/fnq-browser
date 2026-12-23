// clang -O1 heic.c -o conv -framework ImageIO -framework CoreGraphics -framework CoreFoundation
// sandbox-exec -D CONV=$PWD/conv -f heic.sb $PWD/conv jpg < in.heic > out.jpg
// stdin -> stdout, with no files. "jpg": any picture to a clean JPEG with the pixels turned upright. "pdf": draws every page anew.
#include <ImageIO/ImageIO.h>
#include <CoreGraphics/CoreGraphics.h>
#include <CoreFoundation/CoreFoundation.h>
#include <unistd.h>
#include <string.h>
#include <stdio.h>
static CFDataRef in(void){CFMutableDataRef d=CFDataCreateMutable(0,0);UInt8 b[65536];ssize_t n;while((n=read(0,b,sizeof b))>0)CFDataAppendBytes(d,b,n);return d;}
static void out(CFDataRef d){const UInt8*p=CFDataGetBytePtr(d);CFIndex n=CFDataGetLength(d);while(n>0){ssize_t w=write(1,p,n);if(w<=0)return;p+=w;n-=w;}}
int main(int c,char**v){
  CFDataRef d=in(); CFMutableDataRef o=CFDataCreateMutable(0,0);
  if(!strcmp(v[1],"jpg")){
    CGImageSourceRef s=CGImageSourceCreateWithData(d,0); if(!s||!CGImageSourceGetCount(s)){fprintf(stderr,"no source\n");return 2;}
    size_t i=CGImageSourceGetPrimaryImageIndex(s);
    int big=100000; CFNumberRef m=CFNumberCreate(0,kCFNumberIntType,&big);
    const void*k[]={kCGImageSourceCreateThumbnailFromImageAlways,kCGImageSourceCreateThumbnailWithTransform,kCGImageSourceThumbnailMaxPixelSize};
    const void*w[]={kCFBooleanTrue,kCFBooleanTrue,m};
    CFDictionaryRef opt=CFDictionaryCreate(0,k,w,3,&kCFTypeDictionaryKeyCallBacks,&kCFTypeDictionaryValueCallBacks);
    CGImageRef im=CGImageSourceCreateThumbnailAtIndex(s,i,opt); if(!im){fprintf(stderr,"no image, status %d\n",CGImageSourceGetStatusAtIndex(s,i));return 3;}
    float q=.9; CFNumberRef qn=CFNumberCreate(0,kCFNumberFloatType,&q);
    const void*k2[]={kCGImageDestinationLossyCompressionQuality};const void*w2[]={qn};
    CFDictionaryRef p=CFDictionaryCreate(0,k2,w2,1,&kCFTypeDictionaryKeyCallBacks,&kCFTypeDictionaryValueCallBacks);
    CGImageDestinationRef t=CGImageDestinationCreateWithData(o,CFSTR("public.jpeg"),1,0);
    CGImageDestinationAddImage(t,im,p); if(!CGImageDestinationFinalize(t)){fprintf(stderr,"no jpeg\n");return 4;}
  } else {
    CGDataProviderRef r=CGDataProviderCreateWithCFData(d); CGPDFDocumentRef f=CGPDFDocumentCreateWithProvider(r); if(!f){fprintf(stderr,"no pdf\n");return 5;}
    CGDataConsumerRef e=CGDataConsumerCreateWithCFData(o); CGContextRef x=CGPDFContextCreate(e,0,0);
    for(size_t n=1;n<=CGPDFDocumentGetNumberOfPages(f);n++){CGPDFPageRef g=CGPDFDocumentGetPage(f,n);CGRect b=CGPDFPageGetBoxRect(g,kCGPDFMediaBox);CGContextBeginPage(x,&b);CGContextDrawPDFPage(x,g);CGContextEndPage(x);}
    CGPDFContextClose(x);
  }
  out(o); return 0; }
