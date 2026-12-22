namespace RookHub.Api.Startup;

public static partial class DomainServicesSetup
{
    /// <summary>Video-Archiv (privat je Konto, 1.178.0): Upload von RepCheck, Zusammenfügen per ffmpeg, Lesen; geteilte Dateien + claim (1.181.0).</summary>
    private static void AddUserVideoServices(IServiceCollection services, IConfiguration configuration)
    {
        services.Configure<RookHub.Api.Services.UserVideos.UserVideoOptions>(
            configuration.GetSection(RookHub.Api.Services.UserVideos.UserVideoOptions.Section));
        services.AddSingleton<RookHub.Api.Services.UserVideos.UserVideoPaths>();
        services.AddSingleton<RookHub.Api.Services.UserVideos.UserVideoAccessTokens>();
        services.AddSingleton<RookHub.Api.Services.UserVideos.UserVideoProcessingQueue>();
        services.AddSingleton<RookHub.Api.Services.UserVideos.IUserVideoMuxer, RookHub.Api.Services.UserVideos.FfmpegUserVideoMuxer>();
        services.AddScoped<RookHub.Api.Services.UserVideos.UserVideoUploadService>();
        services.AddScoped<RookHub.Api.Services.UserVideos.UserVideoFinalizer>();
        services.AddScoped<RookHub.Api.Services.UserVideos.UserVideoService>();
        services.AddScoped<RookHub.Api.Services.UserVideos.UserVideoSharingService>();
        services.AddScoped<RookHub.Api.Services.UserVideos.UserVideoProgressService>();
        services.AddScoped<RookHub.Api.Services.UserVideos.CourseVideoNumberStore>();
        services.AddSingleton<RookHub.Api.Services.UserVideos.CourseVideoBackfill>();
        services.AddScoped<RookHub.Api.Services.UserVideos.UserCourseVideoListService>();
        services.AddScoped<RookHub.Api.Services.UserVideos.UserCourseVideoCacheService>();
    }
}
