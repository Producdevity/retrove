/* One decoder of MP3 or AAC packets per module instance. */
#include "common.h"

#include "minimp3.h"

#define EXPORT( name ) __attribute__( ( export_name( #name ) ) )
#define MAX_FRAMES 2048
#define MAX_OUTPUT_CHANNELS 8
/* Beyond anything an encoder makes from audio in the range -1 to 1. */
#define MAX_LEVEL 16.0f
#define BROKEN -1

static NeAACDecHandle s_aac;
static mp3dec_t s_mp3;
static unsigned char* s_input;
static size_t s_inputSize;
static int s_channels;
static int s_replicated;
static float s_output[MAX_FRAMES * MAX_OUTPUT_CHANNELS];

/* Memory for the next packet or configuration, or 0. */
EXPORT( input ) unsigned char* input( size_t size )
{
	if ( size > s_inputSize )
	{
		free( s_input );
		s_input = malloc( size );
		s_inputSize = s_input ? size : 0;
	}
	return s_input;
}
EXPORT( output ) const float* output( void )
{
	return s_output;
}
/* Channels of the packet decoded last, whose samples are interleaved. */
EXPORT( channels ) int channels( void )
{
	return s_channels;
}

/* Whether the AAC packet decoded last has data for spectral band replication. */
EXPORT( replicated ) int replicated( void )
{
	return s_replicated;
}

static void close_aac( void )
{
	if ( s_aac )
		NeAACDecClose( s_aac );
	s_aac = NULL;
}

/* Starts over as an MP3 decoder. */
EXPORT( openMp3 ) void open_mp3( void )
{
	close_aac();
	memset( &s_mp3, 0, sizeof( s_mp3 ) );
}

/* Starts over as an AAC decoder for the AudioSpecificConfig in the input. Returns whether it can. */
EXPORT( openAac ) int open_aac( size_t size, int replicateBands )
{
	unsigned long rate;
	unsigned char channelCount;
	close_aac();
	s_aac = NeAACDecOpen();
	if ( !s_aac )
		return 0;
	NeAACDecConfigurationPtr config = NeAACDecGetCurrentConfiguration( s_aac );
	config->outputFormat = FAAD_FMT_FLOAT;
	config->dontUpSampleImplicitSBR = !replicateBands;
	if ( !NeAACDecSetConfiguration( s_aac, config ) || NeAACDecInit2( s_aac, s_input, size, &rate, &channelCount ) < 0 )
	{
		close_aac();
		return 0;
	}
	/* FAAD2 leaves out the first packet's samples, which Core Audio counts as priming. */
	NeAACDecPostSeekReset( s_aac, 1 );
	return 1;
}

static int decode_aac( size_t size )
{
	NeAACDecFrameInfo info;
	void* samples = s_output;
	if ( !NeAACDecDecode2( s_aac, &info, s_input, size, &samples, sizeof( s_output ) ) || info.error || !info.channels )
		return 0;
	s_channels = info.channels;
	s_replicated = info.sbr == SBR_UPSAMPLED;
	return info.samples / info.channels;
}

static int plausible( size_t count )
{
	for ( size_t i = 0; i < count; ++i )
		if ( !( s_output[i] >= -MAX_LEVEL && s_output[i] <= MAX_LEVEL ) )
			return 0;
	return 1;
}

/*
Decodes the packet in the input. Returns its frames, or 0 if it is damaged or needs an earlier one.
After BROKEN the damage would last, because later packets build on it, until the decoder is opened again.
*/
EXPORT( decode ) int decode( size_t size )
{
	mp3dec_frame_info_t info;
	int frames;
	if ( s_aac )
		frames = decode_aac( size );
	else
	{
		frames = mp3dec_decode_frame( &s_mp3, s_input, (int)size, s_output, &info );
		s_channels = info.channels;
	}
	return plausible( (size_t)frames * s_channels ) ? frames : BROKEN;
}
